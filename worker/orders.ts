import {
  CARD_HOLD_MINUTES,
  DEFAULT_SETTINGS,
  MAX_BOOKS_PER_ORDER,
  MAX_UNPAID_BOOKS,
  MIN_CARD_TOTAL,
  canSelfRefund,
  depositExpiresAt,
  isPickupDay,
  isValidYmd,
  normalizeOrder,
  orderName,
  penaltyUntil,
  todayKst,
} from '../shared/policy.ts';
import type { Book, Order, OrderStatus, PayMethod, Restriction, ShopSettings } from '../shared/types.ts';
import type { Caller } from './auth.ts';
import type { Env } from './env.ts';
import type { Firestore, Tx } from './firestore.ts';
import { ApiError, text } from './http.ts';
import { TossError, cancelPayment, confirmPayment, getPayment, payLabel, type TossPayment } from './toss.ts';

/** 이 시간이 지나도 결과가 저장되지 않은 결제·환불은 서버가 토스에 다시 물어본다. */
const STUCK_MS = 2 * 60_000;
const CRON_BATCH = 7;

const ORDER_ID = /^GN[A-Za-z0-9-]{4,40}$/;

export interface Ctx {
  env: Env;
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
  const method = body.method as PayMethod;
  if (method !== 'card' && method !== 'transfer') throw new ApiError(400, 'bad_method', '결제 방법을 선택해 주세요.');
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

    if (method === 'card' && (!settings.cardEnabled || !ctx.env.TOSS_SECRET_KEY || !ctx.env.TOSS_CLIENT_KEY))
      throw new ApiError(400, 'method_off', '지금은 온라인 결제를 쓸 수 없습니다. 계좌입금을 선택해 주세요.');
    if (method === 'transfer' && (!settings.transferEnabled || !settings.accountNumber))
      throw new ApiError(400, 'method_off', '지금은 계좌입금을 쓸 수 없습니다. 온라인 결제를 선택해 주세요.');
    if (!isValidYmd(pickupDate) || !isPickupDay(pickupDate, method, settings.closedDates, ctx.now))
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
    if (method === 'card' && total < MIN_CARD_TOTAL)
      throw new ApiError(400, 'too_cheap', `온라인 결제는 ${MIN_CARD_TOTAL}원부터 할 수 있습니다.`);

    const unpaid = await tx.query('orders', [
      ['buyerEmail', 'EQUAL', caller.email],
      ['status', 'IN', ['pending_payment', 'awaiting_deposit'] satisfies OrderStatus[]],
    ]);
    const held = unpaid.reduce((n, o) => n + normalizeOrder(o.id, o.data).bookIds.length, 0);
    if (held + items.length > MAX_UNPAID_BOOKS)
      throw new ApiError(409, 'too_many_unpaid', '아직 결제하지 않은 주문이 많습니다. 먼저 결제하거나 취소해 주세요.');

    const order: Order = {
      id,
      buyerEmail: caller.email,
      buyerUid: caller.uid,
      studentId,
      buyerName,
      items,
      bookIds,
      total,
      method,
      status: method === 'card' ? 'pending_payment' : 'awaiting_deposit',
      pickupDate,
      pickupPlace: `${settings.pickupPlace} · ${settings.pickupTime}`,
      createdAtMs: ctx.now,
      updatedAtMs: ctx.now,
      expiresAtMs: method === 'card' ? ctx.now + CARD_HOLD_MINUTES * 60_000 : depositExpiresAt(pickupDate),
    };
    tx.create(`orders/${id}`, { ...order });
    for (const item of items) tx.merge(`books/${item.bookId}`, { status: '예약중', orderId: id }, true);
    return order;
  });
}

// ---------------------------------------------------------------- 온라인 결제

async function customerKey(env: Env, uid: string): Promise<string> {
  const data = new TextEncoder().encode(`${uid}:${env.TOSS_SECRET_KEY}`);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return [...hash].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** 결제창을 띄우기 직전에 부른다. 시도할 때마다 토스 주문번호를 새로 만든다. */
export async function preparePayment(ctx: Ctx, caller: Caller, body: Record<string, unknown>) {
  const id = assertOrderId(body.orderId);
  const order = await ctx.db.transaction(async (tx) => {
    const o = await loadOrder(tx, id);
    assertOwner(o, caller);
    if (o.status !== 'pending_payment') throw new ApiError(409, 'not_payable', '결제할 수 있는 주문이 아닙니다.');
    if (o.expiresAtMs <= ctx.now)
      throw new ApiError(409, 'expired', '결제 시간이 지나 예약이 풀렸습니다. 다시 주문해 주세요.');
    const attempt = (o.paymentAttempt ?? 0) + 1;
    const patch = { paymentAttempt: attempt, tossOrderId: `${id}_${attempt}` };
    setOrder(tx, ctx, id, patch);
    return { ...o, ...patch };
  });
  return {
    tossOrderId: order.tossOrderId,
    amount: order.total,
    orderName: orderName(order.items),
    customerKey: await customerKey(ctx.env, caller.uid),
    customerName: order.buyerName,
    customerEmail: order.buyerEmail,
    expiresAtMs: order.expiresAtMs,
  };
}

type Settled = 'paid' | 'refunded' | 'retry' | 'cancelled' | 'unchanged';

/** 토스가 알려 준 결제 상태를 주문에 반영한다. 여러 번 불러도 결과가 같다. */
async function applyPayment(ctx: Ctx, id: string, payment: TossPayment): Promise<Settled> {
  const result = await ctx.db.transaction(async (tx): Promise<Settled | 'orphan'> => {
    const order = await loadOrder(tx, id);
    if (payment.paymentKey !== order.paymentKey || payment.orderId !== order.tossOrderId) return 'unchanged';

    if (payment.status === 'DONE') {
      if (payment.totalAmount !== order.total) throw new Error(`결제 금액 불일치: ${id}`);
      if (order.status === 'confirming' || order.status === 'pending_payment') {
        await setBooks(tx, order, { status: '판매 완료', orderId: id });
        setOrder(tx, ctx, id, {
          status: 'paid',
          paidAtMs: ctx.now,
          payLabel: payLabel(payment),
          receiptUrl: payment.receipt?.url,
        });
        return 'paid';
      }
      if (order.status === 'cancelled') return 'orphan';
      return order.status === 'paid' ? 'paid' : 'unchanged';
    }

    if (payment.status === 'CANCELED') {
      if (order.status === 'refunded') return 'refunded';
      if (order.status === 'confirming') {
        await closeOrder(tx, ctx, order, 'cancelled', '결제가 취소되었습니다.');
        return 'cancelled';
      }
      if (['paid', 'picked_up', 'refunding'].includes(order.status)) {
        const reason = order.closeReason ?? '결제사에서 취소되었습니다.';
        if ((order.refundFrom ?? order.status) === 'picked_up')
          setOrder(tx, ctx, id, { status: 'refunded', closedAtMs: ctx.now, closeReason: reason });
        else await closeOrder(tx, ctx, order, 'refunded', reason);
        return 'refunded';
      }
      return 'unchanged';
    }

    if (order.status !== 'confirming') return 'unchanged';
    if (order.expiresAtMs <= ctx.now) {
      await closeOrder(tx, ctx, order, 'cancelled', '결제가 끝나지 않아 자동 취소되었습니다.');
      return 'cancelled';
    }
    setOrder(tx, ctx, id, { status: 'pending_payment', paymentKey: undefined });
    return 'retry';
  });

  if (result === 'orphan') {
    // 주문이 이미 풀린 뒤에 결제가 끝난 드문 경우. 책을 줄 수 없으니 바로 돌려준다.
    await cancelPayment(ctx.env, payment.paymentKey, `orphan-${payment.orderId}`, '주문이 취소된 뒤 결제되어 자동 환불');
    return 'cancelled';
  }
  return result;
}

export async function confirmOrder(
  ctx: Ctx,
  caller: Caller,
  body: Record<string, unknown>,
): Promise<{ orderId: string; status: 'paid' | 'confirming' }> {
  const tossOrderId = text(body.orderId, '주문번호', 64);
  const paymentKey = text(body.paymentKey, '결제 정보', 200);
  const id = assertOrderId(tossOrderId.split('_')[0]);

  const claimed = await ctx.db.transaction(async (tx) => {
    const order = await loadOrder(tx, id);
    assertOwner(order, caller);
    if (order.paymentKey === paymentKey && ['paid', 'picked_up'].includes(order.status)) return null;
    const retrying = order.status === 'confirming' && order.paymentKey === paymentKey;
    if (!retrying && order.status !== 'pending_payment')
      throw new ApiError(409, 'not_payable', '예약이 이미 풀린 주문이라 결제하지 않았습니다. 다시 주문해 주세요.');
    if (order.tossOrderId !== tossOrderId)
      throw new ApiError(409, 'stale_attempt', '다른 창에서 결제를 다시 시작했습니다. 이 결제는 청구되지 않습니다.');
    if (Number(body.amount) !== order.total)
      throw new ApiError(400, 'amount_mismatch', '결제 금액이 주문 금액과 달라 결제를 중단했습니다. 청구되지 않습니다.');
    if (!retrying) setOrder(tx, ctx, id, { status: 'confirming', paymentKey });
    return order;
  });
  if (!claimed) return { orderId: id, status: 'paid' };

  let payment: TossPayment;
  let failure: unknown;
  try {
    payment = await confirmPayment(ctx.env, { paymentKey, orderId: tossOrderId, amount: claimed.total });
  } catch (err) {
    // 승인 요청이 실패했거나 응답이 끊겼다. 실제로 결제됐는지는 토스에 다시 물어봐야 안다.
    failure = err;
    const definite = err instanceof TossError && err.status < 500 && err.code !== 'IDEMPOTENT_REQUEST_PROCESSING';
    try {
      payment = await getPayment(ctx.env, paymentKey);
    } catch (lookup) {
      if (!definite || !(lookup instanceof TossError) || lookup.status !== 404) {
        console.error('결제 확인 보류', id, err, lookup);
        return { orderId: id, status: 'confirming' };
      }
      payment = { paymentKey, orderId: tossOrderId, status: 'ABORTED', totalAmount: 0, balanceAmount: 0 };
    }
    if (!definite && payment.status !== 'DONE') return { orderId: id, status: 'confirming' };
  }

  if (payment.status === 'WAITING_FOR_DEPOSIT') {
    await cancelPayment(ctx.env, paymentKey, `va-${tossOrderId}`, '가상계좌 미지원');
    failure = new TossError('VIRTUAL_ACCOUNT', '가상계좌는 지원하지 않습니다. 카드나 간편결제를 선택해 주세요.', 400);
  }

  const result = await applyPayment(ctx, id, payment);
  if (result === 'paid') return { orderId: id, status: 'paid' };
  const reason = failure instanceof TossError ? failure.message : '결제가 승인되지 않았습니다.';
  throw new ApiError(402, result === 'retry' ? 'payment_failed' : 'order_closed', reason);
}

/** 토스 웹훅. 본문은 믿지 않고, 우리 주문의 결제를 토스에 다시 조회한 결과만 반영한다. */
export async function handleWebhook(ctx: Ctx, body: Record<string, unknown>): Promise<void> {
  const data = (body.data ?? {}) as { orderId?: unknown; paymentKey?: unknown };
  const id = typeof data.orderId === 'string' ? (data.orderId.split('_')[0] ?? '') : '';
  if (!ORDER_ID.test(id)) return;
  const snap = await ctx.db.get(`orders/${id}`);
  if (!snap || !snap.data.paymentKey || snap.data.paymentKey !== data.paymentKey) return;
  const status = snap.data.status as OrderStatus;
  // 승인·환불을 처리 중인 요청이 있으면 그쪽에 맡긴다. 멈춘 건 cron 이 정리한다.
  if (status === 'confirming' || status === 'refunding') return;
  await applyPayment(ctx, id, await getPayment(ctx.env, String(snap.data.paymentKey)));
}

// ---------------------------------------------------------------- 취소와 환불

async function runCardRefund(ctx: Ctx, order: Order): Promise<void> {
  const paymentKey = order.paymentKey;
  if (!paymentKey) throw new Error(`paymentKey 없는 온라인 주문: ${order.id}`);
  let payment: TossPayment;
  try {
    payment = await cancelPayment(ctx.env, paymentKey, order.refundKey ?? order.id, order.closeReason ?? '구매자 요청');
  } catch (err) {
    const current = await getPayment(ctx.env, paymentKey).catch(() => null);
    if (current?.status !== 'CANCELED') {
      const definite = err instanceof TossError && err.status < 500 && err.code !== 'IDEMPOTENT_REQUEST_PROCESSING';
      if (!definite || !current) {
        // 결과를 아직 모른다. '환불 처리 중'으로 두면 cron 이 다시 확인한다.
        console.error('환불 확인 보류', order.id, err);
        return;
      }
      await ctx.db.transaction(async (tx) => {
        const now = await loadOrder(tx, order.id);
        if (now.status === 'refunding')
          setOrder(tx, ctx, order.id, { status: now.refundFrom ?? 'paid', refundFrom: undefined, closeReason: undefined });
      });
      throw new ApiError(502, 'refund_failed', `환불하지 못했습니다: ${err.message}`);
    }
    payment = current;
  }
  await applyPayment(ctx, order.id, payment);
}

export async function cancelByBuyer(ctx: Ctx, caller: Caller, rawId: string, body: Record<string, unknown>) {
  const id = assertOrderId(rawId);
  const refund = await ctx.db.transaction(async (tx): Promise<Order | null> => {
    const order = await loadOrder(tx, id);
    assertOwner(order, caller);

    const sentMoney = order.status === 'paid' || (order.status === 'awaiting_deposit' && order.depositNotifiedAtMs);
    if (order.status === 'pending_payment' || (order.status === 'awaiting_deposit' && !sentMoney)) {
      await closeOrder(tx, ctx, order, 'cancelled', '구매자가 취소했습니다.');
      return null;
    }
    if (!sentMoney) throw new ApiError(409, 'not_cancellable', '지금은 취소할 수 없는 주문입니다.');
    if (!canSelfRefund(order.pickupDate, ctx.now))
      throw new ApiError(409, 'too_late', '수령일부터는 직접 취소할 수 없습니다. 1:1 문의로 알려 주세요.');

    if (order.method === 'transfer') {
      setOrder(tx, ctx, id, {
        status: 'refund_requested',
        refundAccount: text(body.refundAccount, '환불받을 계좌', 80),
        closeReason: '구매자가 취소했습니다.',
      });
      return null;
    }
    return startRefund(tx, ctx, order, '구매자가 취소했습니다.');
  });
  if (refund) await runCardRefund(ctx, refund);
}

function startRefund(tx: Tx, ctx: Ctx, order: Order, reason: string): Order {
  const patch: Partial<Order> = {
    status: 'refunding',
    refundFrom: order.status,
    refundKey: `${order.tossOrderId}-${ctx.now}`,
    closeReason: reason,
  };
  setOrder(tx, ctx, order.id, patch);
  return { ...order, ...patch };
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
  const refund = await ctx.db.transaction(async (tx): Promise<Order | null> => {
    const order = await loadOrder(tx, id);
    const need = (...from: OrderStatus[]) => {
      if (!from.includes(order.status))
        throw new ApiError(409, 'bad_state', '주문 상태가 이미 바뀌었습니다. 새로 확인해 주세요.');
    };
    switch (action) {
      case 'confirm_deposit':
        need('awaiting_deposit');
        await setBooks(tx, order, { status: '판매 완료', orderId: id });
        setOrder(tx, ctx, id, { status: 'paid', paidAtMs: ctx.now, payLabel: '계좌입금' });
        return null;
      case 'picked_up':
        need('paid');
        await setBooks(tx, order, { status: '판매 완료', orderId: '' });
        setOrder(tx, ctx, id, { status: 'picked_up', pickedUpAtMs: ctx.now });
        return null;
      case 'cancel':
        need('awaiting_deposit', 'pending_payment');
        await closeOrder(tx, ctx, order, 'cancelled', '동아리에서 취소했습니다.');
        return null;
      case 'cancel_unpaid':
        need('awaiting_deposit');
        await addPenalty(tx, ctx, order.buyerEmail, '미입금');
        await closeOrder(tx, ctx, order, 'cancelled', '입금이 확인되지 않아 취소했습니다.');
        return null;
      case 'no_show':
        need('paid');
        if (order.noShow) throw new ApiError(409, 'bad_state', '이미 미수령으로 기록한 주문입니다.');
        await addPenalty(tx, ctx, order.buyerEmail, '미수령');
        setOrder(tx, ctx, id, { noShow: true });
        return null;
      case 'reschedule': {
        need('paid');
        const date = body.pickupDate;
        if (!isValidYmd(date) || date < todayKst(ctx.now))
          throw new ApiError(400, 'bad_pickup', '오늘 이후 날짜를 선택해 주세요.');
        setOrder(tx, ctx, id, { pickupDate: date, noShow: false });
        return null;
      }
      case 'refund':
        need('paid', 'picked_up', 'refund_requested');
        if (order.method === 'card') return startRefund(tx, ctx, order, '동아리에서 환불했습니다.');
        if (order.status === 'picked_up')
          setOrder(tx, ctx, id, { status: 'refunded', closedAtMs: ctx.now, closeReason: '동아리에서 환불했습니다.' });
        else await closeOrder(tx, ctx, order, 'refunded', order.closeReason ?? '동아리에서 환불했습니다.');
        return null;
      default:
        throw new ApiError(400, 'bad_action', '알 수 없는 작업입니다.');
    }
  });
  if (refund) await runCardRefund(ctx, refund);
}

// ---------------------------------------------------------------- 자동 정리 (cron)

export async function sweep(ctx: Ctx, opts: { deposits: boolean }): Promise<number> {
  const statuses: OrderStatus[] = ['pending_payment', 'confirming', 'refunding'];
  if (opts.deposits) statuses.push('awaiting_deposit');
  const snaps = await ctx.db.query('orders', [['status', 'IN', statuses]], { limit: 200 });
  const due = snaps
    .map((s) => normalizeOrder(s.id, s.data))
    .filter((o) => {
      if (o.status === 'confirming' || o.status === 'refunding') return o.updatedAtMs < ctx.now - STUCK_MS;
      return o.expiresAtMs <= ctx.now && !o.depositNotifiedAtMs;
    })
    .sort((a, b) => a.updatedAtMs - b.updatedAtMs)
    .slice(0, CRON_BATCH);

  for (const order of due) {
    try {
      if (order.status === 'refunding') await runCardRefund(ctx, order);
      else if (order.status === 'confirming') await settleStuck(ctx, order);
      else
        await ctx.db.transaction(async (tx) => {
          const fresh = await loadOrder(tx, order.id);
          if (fresh.status !== order.status || fresh.depositNotifiedAtMs) return;
          const reason =
            fresh.status === 'pending_payment'
              ? '결제가 끝나지 않아 자동 취소되었습니다.'
              : '입금 마감이 지나 자동 취소되었습니다.';
          await closeOrder(tx, ctx, fresh, 'cancelled', reason);
        });
    } catch (err) {
      console.error('자동 정리 실패', order.id, err);
    }
  }
  return due.length;
}

async function settleStuck(ctx: Ctx, order: Order): Promise<void> {
  const paymentKey = order.paymentKey ?? '';
  let payment: TossPayment;
  try {
    payment = await getPayment(ctx.env, paymentKey);
  } catch (err) {
    if (!(err instanceof TossError) || err.status !== 404) throw err;
    payment = {
      paymentKey,
      orderId: order.tossOrderId ?? '',
      status: 'EXPIRED',
      totalAmount: 0,
      balanceAmount: 0,
    };
  }
  await applyPayment(ctx, order.id, payment);
}
