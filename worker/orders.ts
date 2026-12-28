import {
  DEFAULT_SETTINGS,
  MAX_BOOKS_PER_ORDER,
  MAX_UNPAID_BOOKS,
  canSelfRefund,
  depositExpiresAt,
  isPickupDay,
  isValidYmd,
  normalizeOrder,
  penaltyUntil,
  todayKst,
} from '../shared/policy.ts';
import type { Book, Order, OrderStatus, Restriction, ShopSettings } from '../shared/types.ts';
import type { Caller } from './auth.ts';
import type { Firestore, Tx } from './firestore.ts';
import { ApiError, text } from './http.ts';

/** 한 번에 너무 많이 처리하면 Cloudflare 무료 한도를 넘는다. 남은 주문은 다음 번에 처리한다. */
const CRON_BATCH = 7;

const ORDER_ID = /^GN[A-Za-z0-9-]{4,40}$/;

export interface Ctx {
  db: Firestore;
  now: number;
}

// ---------------------------------------------------------------- 공통

function newOrderId(now: number): string {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const rand = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => alphabet[b % 32]).join('');
  return `GN${todayKst(now).slice(2).replace(/-/g, '')}-${rand}`;
}

function assertOrderId(id: unknown): string {
  if (typeof id !== 'string' || !ORDER_ID.test(id)) throw new ApiError(404, 'not_found', '주문을 찾을 수 없습니다.');
  return id;
}

async function loadOrder(tx: Tx, id: string): Promise<Order> {
  const snap = await tx.get(`orders/${id}`);
  if (!snap) throw new ApiError(404, 'not_found', '주문을 찾을 수 없습니다.');
  return normalizeOrder(id, snap.data);
}

function assertOwner(order: Order, caller: Caller): void {
  if (order.buyerEmail !== caller.email) throw new ApiError(404, 'not_found', '주문을 찾을 수 없습니다.');
}

function setOrder(tx: Tx, ctx: Ctx, id: string, patch: Partial<Order>): void {
  tx.merge(`orders/${id}`, { ...patch, updatedAtMs: ctx.now }, true);
}

/** 이 주문이 잡고 있는 책의 상태를 바꾼다. 다른 주문이 잡은 책은 건드리지 않는다. */
async function setBooks(tx: Tx, order: Order, patch: { status: Book['status']; orderId: string }): Promise<void> {
  const snaps = await tx.getAll(order.bookIds.map((id) => `books/${id}`));
  for (const snap of snaps) {
    if (snap && snap.data.orderId === order.id) tx.merge(`books/${snap.id}`, patch, true);
  }
}

const releaseBooks = (tx: Tx, order: Order) => setBooks(tx, order, { status: '판매중', orderId: '' });

async function closeOrder(tx: Tx, ctx: Ctx, order: Order, status: 'cancelled' | 'refunded', reason: string) {
  await releaseBooks(tx, order);
  setOrder(tx, ctx, order.id, { status, closeReason: reason, closedAtMs: ctx.now, refundAccount: undefined });
}

async function addPenalty(tx: Tx, ctx: Ctx, email: string, reason: string): Promise<void> {
  const prev = (await tx.get(`restrictions/${email}`))?.data as Partial<Restriction> | undefined;
  const strikes = (prev?.strikes ?? 0) + 1;
  tx.merge(`restrictions/${email}`, {
    email,
    strikes,
    blockedUntilMs: Math.max(prev?.blockedUntilMs ?? 0, penaltyUntil(strikes, ctx.now)),
    reason,
    updatedAtMs: ctx.now,
  });
}

// ---------------------------------------------------------------- 주문 만들기

export async function createOrder(ctx: Ctx, caller: Caller, body: Record<string, unknown>): Promise<Order> {
  const studentId = text(body.studentId, '학번', 10);
  if (!/^\d{3,10}$/.test(studentId)) throw new ApiError(400, 'bad_student_id', '학번은 숫자로 입력해 주세요.');
  const buyerName = text(body.buyerName, '이름', 20);
  const pickupDate = body.pickupDate;

  const bookIds = Array.isArray(body.bookIds) ? [...new Set(body.bookIds)] : [];
  if (!bookIds.length || !bookIds.every((id): id is string => typeof id === 'string' && /^[\w-]{1,100}$/.test(id)))
    throw new ApiError(400, 'no_books', '구매할 책을 선택해 주세요.');
  if (bookIds.length > MAX_BOOKS_PER_ORDER)
    throw new ApiError(400, 'too_many', `한 번에 ${MAX_BOOKS_PER_ORDER}권까지 주문할 수 있습니다.`);

  const id = newOrderId(ctx.now);
  return ctx.db.transaction(async (tx) => {
    const [settingsSnap, restrictionSnap, userSnap, ...bookSnaps] = await tx.getAll([
      'settings/main',
      `restrictions/${caller.email}`,
      `users/${caller.email}`,
      ...bookIds.map((b) => `books/${b}`),
    ]);
    const settings: ShopSettings = { ...DEFAULT_SETTINGS, ...(settingsSnap?.data as Partial<ShopSettings>) };

    if (!userSnap?.data.agreedAt) throw new ApiError(403, 'terms_required', '약관에 동의한 뒤 주문할 수 있습니다.');
    const blockedUntil = Number(restrictionSnap?.data.blockedUntilMs ?? 0);
    if (blockedUntil > ctx.now)
      throw new ApiError(403, 'restricted', `미입금 또는 미수령으로 ${todayKst(blockedUntil)}까지 주문할 수 없습니다.`);

    if (!settings.transferEnabled || !settings.accountNumber)
      throw new ApiError(400, 'closed', '지금은 주문을 받지 않습니다. 동아리 공지를 확인해 주세요.');
    if (!isValidYmd(pickupDate) || !isPickupDay(pickupDate, settings.closedDates, ctx.now))
      throw new ApiError(400, 'bad_pickup', '선택한 날짜에는 수령할 수 없습니다. 다른 날짜를 골라 주세요.');

    const items = bookSnaps.map((snap) => {
      const book = snap?.data as Book | undefined;
      if (!snap || !book) throw new ApiError(409, 'sold_out', '목록에서 내려간 책이 있습니다. 장바구니를 확인해 주세요.');
      if (book.status !== '판매중')
        throw new ApiError(409, 'sold_out', `「${book.title}」은(는) 방금 다른 학생이 예약했습니다.`);
      const price = Math.round(Number(book.price));
      if (!(price >= 0)) throw new ApiError(409, 'bad_price', `「${book.title}」의 가격이 올바르지 않습니다. 동아리에 문의해 주세요.`);
      return { bookId: snap.id, title: String(book.title), price };
    });
    const total = items.reduce((sum, i) => sum + i.price, 0);

    const unpaid = await tx.query('orders', [
      ['buyerEmail', 'EQUAL', caller.email],
      ['status', 'EQUAL', 'awaiting_deposit' satisfies OrderStatus],
    ]);
    const held = unpaid.reduce((n, o) => n + normalizeOrder(o.id, o.data).bookIds.length, 0);
    if (held + items.length > MAX_UNPAID_BOOKS)
      throw new ApiError(409, 'too_many_unpaid', '아직 입금하지 않은 주문이 많습니다. 먼저 입금하거나 취소해 주세요.');

    const order: Order = {
      id,
      buyerEmail: caller.email,
      buyerUid: caller.uid,
      studentId,
      buyerName,
      items,
      bookIds,
      total,
      status: 'awaiting_deposit',
      pickupDate,
      pickupPlace: `${settings.pickupPlace} · ${settings.pickupTime}`,
      createdAtMs: ctx.now,
      updatedAtMs: ctx.now,
      expiresAtMs: depositExpiresAt(pickupDate),
    };
    tx.create(`orders/${id}`, { ...order });
    for (const item of items) tx.merge(`books/${item.bookId}`, { status: '예약중', orderId: id }, true);
    return order;
  });
}

// ---------------------------------------------------------------- 취소와 환불

export async function cancelByBuyer(ctx: Ctx, caller: Caller, rawId: string, body: Record<string, unknown>) {
  const id = assertOrderId(rawId);
  await ctx.db.transaction(async (tx) => {
    const order = await loadOrder(tx, id);
    assertOwner(order, caller);

    const sentMoney = order.status === 'paid' || (order.status === 'awaiting_deposit' && order.depositNotifiedAtMs);
    if (order.status === 'awaiting_deposit' && !sentMoney) return closeOrder(tx, ctx, order, 'cancelled', '구매자가 취소했습니다.');
    if (!sentMoney) throw new ApiError(409, 'not_cancellable', '지금은 취소할 수 없는 주문입니다.');
    if (!canSelfRefund(order.pickupDate, ctx.now))
      throw new ApiError(409, 'too_late', '수령일부터는 직접 취소할 수 없습니다. 1:1 문의로 알려 주세요.');

    setOrder(tx, ctx, id, {
      status: 'refund_requested',
      refundAccount: text(body.refundAccount, '환불받을 계좌', 80),
      closeReason: '구매자가 취소했습니다.',
    });
  });
}

export async function notifyDeposit(ctx: Ctx, caller: Caller, rawId: string): Promise<void> {
  const id = assertOrderId(rawId);
  await ctx.db.transaction(async (tx) => {
    const order = await loadOrder(tx, id);
    assertOwner(order, caller);
    if (order.status !== 'awaiting_deposit') throw new ApiError(409, 'bad_state', '입금을 기다리는 주문이 아닙니다.');
    setOrder(tx, ctx, id, { depositNotifiedAtMs: ctx.now });
  });
}

// ---------------------------------------------------------------- 동아리 관리

export async function adminAction(ctx: Ctx, rawId: string, body: Record<string, unknown>): Promise<void> {
  const id = assertOrderId(rawId);
  const action = String(body.action);
  await ctx.db.transaction(async (tx) => {
    const order = await loadOrder(tx, id);
    const need = (...from: OrderStatus[]) => {
      if (!from.includes(order.status))
        throw new ApiError(409, 'bad_state', '주문 상태가 이미 바뀌었습니다. 새로 확인해 주세요.');
    };
    switch (action) {
      case 'confirm_deposit':
        need('awaiting_deposit');
        await setBooks(tx, order, { status: '판매 완료', orderId: id });
        setOrder(tx, ctx, id, { status: 'paid', paidAtMs: ctx.now });
        return;
      case 'picked_up':
        need('paid');
        await setBooks(tx, order, { status: '판매 완료', orderId: '' });
        setOrder(tx, ctx, id, { status: 'picked_up', pickedUpAtMs: ctx.now });
        return;
      case 'cancel':
        need('awaiting_deposit');
        await closeOrder(tx, ctx, order, 'cancelled', '동아리에서 취소했습니다.');
        return;
      case 'cancel_unpaid':
        need('awaiting_deposit');
        await addPenalty(tx, ctx, order.buyerEmail, '미입금');
        await closeOrder(tx, ctx, order, 'cancelled', '입금이 확인되지 않아 취소했습니다.');
        return;
      case 'no_show':
        need('paid');
        if (order.noShow) throw new ApiError(409, 'bad_state', '이미 미수령으로 기록한 주문입니다.');
        await addPenalty(tx, ctx, order.buyerEmail, '미수령');
        setOrder(tx, ctx, id, { noShow: true });
        return;
      case 'reschedule': {
        need('paid');
        const date = body.pickupDate;
        if (!isValidYmd(date) || date < todayKst(ctx.now))
          throw new ApiError(400, 'bad_pickup', '오늘 이후 날짜를 선택해 주세요.');
        setOrder(tx, ctx, id, { pickupDate: date, noShow: false });
        return;
      }
      case 'refund':
        need('paid', 'picked_up', 'refund_requested');
        if (order.status === 'picked_up')
          setOrder(tx, ctx, id, { status: 'refunded', closedAtMs: ctx.now, closeReason: '동아리에서 환불했습니다.' });
        else await closeOrder(tx, ctx, order, 'refunded', order.closeReason ?? '동아리에서 환불했습니다.');
        return;
      default:
        throw new ApiError(400, 'bad_action', '알 수 없는 작업입니다.');
    }
  });
}

// ---------------------------------------------------------------- 자동 정리 (cron)

/** 마감이 지난 미입금 예약을 푼다. 학생이 입금했다고 알린 주문은 관리자가 확인할 때까지 남긴다. */
export async function sweep(ctx: Ctx): Promise<number> {
  const snaps = await ctx.db.query('orders', [['status', 'IN', ['awaiting_deposit', 'pending_payment', 'confirming']]], { limit: 200 });
  const expired = (o: Order) => o.status === 'awaiting_deposit' && o.expiresAtMs <= ctx.now && !o.depositNotifiedAtMs;
  const due = snaps
    .map((s) => normalizeOrder(s.id, s.data))
    .filter(expired)
    .sort((a, b) => a.expiresAtMs - b.expiresAtMs)
    .slice(0, CRON_BATCH);

  for (const order of due) {
    try {
      await ctx.db.transaction(async (tx) => {
        const fresh = await loadOrder(tx, order.id);
        if (expired(fresh)) await closeOrder(tx, ctx, fresh, 'cancelled', '입금 마감이 지나 자동 취소되었습니다.');
      });
    } catch (err) {
      console.error('자동 정리 실패', order.id, err);
    }
  }
  return due.length;
}
