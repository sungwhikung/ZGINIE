import { MAX_OPEN_OFFERS, MAX_WISHES, SUBJECTS, todayKst } from '../shared/policy.ts';
import type { Inquiry, Offer, OfferStatus, Wish } from '../shared/types.ts';
import { requireAdmin, type Caller } from './auth.ts';
import type { Firestore, Tx } from './firestore.ts';
import { ApiError, text } from './http.ts';

/** 문의, 찾는 책, 책 팔기·기부 신청 */

const OFFER_ID = /^of-[\w-]{4,60}$/;
const PHOTO = /^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;
const PHOTO_CHARS = 400_000;
const OPEN: OfferStatus[] = ['waiting', 'accepted'];

const newId = (prefix: string, now: number) => `${prefix}-${now}-${crypto.randomUUID().slice(0, 8)}`;
const optional = (v: unknown, label: string, max: number) => (typeof v === 'string' && v.trim() ? text(v, label, max) : '');

async function member(db: Firestore, caller: Caller): Promise<{ studentId: string; name: string }> {
  const user = (await db.get(`users/${caller.email}`))?.data;
  if (!user?.agreedAt) throw new ApiError(403, 'terms_required', '약관에 동의한 뒤 이용할 수 있습니다.');
  return { studentId: String(user.studentId ?? ''), name: String(user.displayName ?? '') };
}

// ---------------------------------------------------------------- 1:1 문의

export async function createInquiry(db: Firestore, caller: Caller, body: Record<string, unknown>, now: number): Promise<void> {
  const { name, studentId } = await member(db, caller);
  const waiting = await db.query('inquiries', [['userEmail', 'EQUAL', caller.email], ['status', 'EQUAL', '답변 대기']], { limit: 10 });
  if (waiting.length >= 10) throw new ApiError(409, 'too_many', '답변을 기다리는 문의가 많습니다. 답변을 받은 뒤 보내 주세요.');
  const inquiry: Inquiry = {
    id: newId('inq', now),
    userEmail: caller.email,
    userName: `${studentId} ${name}`.trim().slice(0, 40),
    category: text(body.category, '종류', 20),
    title: text(body.title, '제목', 80),
    content: text(body.content, '내용', 2000),
    status: '답변 대기',
    reply: '',
    createdAt: todayKst(now).replaceAll('-', '.'),
    createdAtMs: now,
  };
  await db.commit([{ op: 'create', path: `inquiries/${inquiry.id}`, data: { ...inquiry } }]);
}

// ---------------------------------------------------------------- 찾는 책

export async function getWishes(db: Firestore, email: string): Promise<Wish[]> {
  const items = (await db.get(`wishes/${email}`))?.data.items;
  return Array.isArray(items) ? (items as Wish[]) : [];
}

export async function saveWish(db: Firestore, caller: Caller, body: Record<string, unknown>, now: number): Promise<Wish[]> {
  const q = text(body.q, '찾는 책', 60);
  await member(db, caller);
  return db.transaction(async (tx) => {
    const prev = ((await tx.get(`wishes/${caller.email}`))?.data.items ?? []) as Wish[];
    const others = prev.filter((w) => w.q !== q);
    if (!body.remove && others.length >= MAX_WISHES)
      throw new ApiError(409, 'too_many', `찾는 책은 ${MAX_WISHES}개까지 적어 둘 수 있습니다.`);
    const items = body.remove ? others : [{ q, at: now }, ...others];
    tx.merge(`wishes/${caller.email}`, { items });
    return items;
  });
}

/** 관리자에게는 누가 찾는지 빼고, 무엇을 몇 명이 찾는지만 보여 준다. */
export async function popularWishes(db: Firestore, caller: Caller): Promise<{ q: string; count: number }[]> {
  requireAdmin(caller);
  const count = new Map<string, number>();
  for await (const { data } of db.list('wishes', 300))
    for (const w of (data.items ?? []) as Wish[]) count.set(w.q, (count.get(w.q) ?? 0) + 1);
  return [...count].map(([q, n]) => ({ q, count: n })).sort((a, b) => b.count - a.count).slice(0, 50);
}

// ---------------------------------------------------------------- 책 팔기·기부

export async function createOffer(db: Firestore, caller: Caller, body: Record<string, unknown>, now: number): Promise<Offer> {
  const kind = body.kind;
  if (kind !== '판매' && kind !== '기부') throw new ApiError(400, 'bad_kind', '판매인지 기부인지 골라 주세요.');
  const subject = String(body.subject);
  if (!(SUBJECTS as readonly string[]).includes(subject)) throw new ApiError(400, 'bad_subject', '과목을 골라 주세요.');
  const price = kind === '판매' ? Number(body.price) : 0;
  if (kind === '판매' && !(Number.isInteger(price) && price >= 100 && price <= 1_000_000))
    throw new ApiError(400, 'bad_price', '받고 싶은 금액을 100원 이상으로 적어 주세요.');
  const photos = Array.isArray(body.photos) ? body.photos : [];
  if (!photos.length || photos.length > 2) throw new ApiError(400, 'no_photo', '책 사진을 한두 장 올려 주세요.');
  if (!photos.every((p) => typeof p === 'string' && p.length <= PHOTO_CHARS && PHOTO.test(p)))
    throw new ApiError(400, 'bad_photo', '이 사진은 올릴 수 없습니다. 다른 사진으로 해 주세요.');

  const { studentId, name } = await member(db, caller);
  const open = await db.query('offers', [['userEmail', 'EQUAL', caller.email], ['status', 'IN', OPEN]]);
  if (open.length >= MAX_OPEN_OFFERS)
    throw new ApiError(409, 'too_many', `한 번에 ${MAX_OPEN_OFFERS}권까지 신청할 수 있습니다. 처리된 뒤 다시 신청해 주세요.`);

  const offer: Offer = {
    id: newId('of', now),
    userEmail: caller.email,
    studentId,
    userName: name,
    kind,
    title: text(body.title, '책 제목', 120),
    author: optional(body.author, '저자·출판사', 80),
    subject,
    condition: text(body.condition, '책 상태', 500),
    price,
    status: 'waiting',
    reply: '',
    createdAtMs: now,
    updatedAtMs: now,
  };
  await db.commit([
    { op: 'create', path: `offers/${offer.id}`, data: { ...offer } },
    { op: 'create', path: `offerPhotos/${offer.id}`, data: { photos } },
  ]);
  return offer;
}

export async function myOffers(db: Firestore, caller: Caller): Promise<Offer[]> {
  const rows = await db.query('offers', [['userEmail', 'EQUAL', caller.email]], { limit: 100 });
  return rows.map((r) => r.data as unknown as Offer).sort((a, b) => b.createdAtMs - a.createdAtMs);
}

/** 동아리가 가져와 달라고 답한 책 수. 홈에서 알려 준다. */
export async function countAccepted(db: Firestore, email: string): Promise<number> {
  const rows = await db.query('offers', [['userEmail', 'EQUAL', email], ['status', 'EQUAL', 'accepted']], { limit: 10 });
  return rows.length;
}

export async function listOffers(db: Firestore, caller: Caller, body: Record<string, unknown>): Promise<Offer[]> {
  requireAdmin(caller);
  const statuses: OfferStatus[] = body.closed ? ['listed', 'declined', 'cancelled'] : ['waiting', 'accepted', 'received'];
  const rows = await db.query('offers', [['status', 'IN', statuses]], { limit: 200 });
  return rows.map((r) => r.data as unknown as Offer).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
}

/** 정산용: 그 달에 돈을 주고 사들인 책 */
export async function boughtOffers(db: Firestore, caller: Caller, month: unknown): Promise<Offer[]> {
  requireAdmin(caller);
  if (typeof month !== 'string' || !/^\d{4}-\d{2}$/.test(month)) throw new ApiError(400, 'bad_month', '정산할 달을 골라 주세요.');
  const rows = await db.query('offers', [['receivedMonth', 'EQUAL', month]], { limit: 1000 });
  return rows.map((r) => r.data as unknown as Offer).filter((o) => (o.agreedPrice ?? 0) > 0);
}

async function loadOffer(db: Firestore | Tx, id: string, caller: Caller): Promise<Offer> {
  const snap = OFFER_ID.test(id) ? await db.get(`offers/${id}`) : null;
  const offer = snap?.data as unknown as Offer | undefined;
  if (!offer || (offer.userEmail !== caller.email && !caller.admin))
    throw new ApiError(404, 'not_found', '신청을 찾을 수 없습니다.');
  return offer;
}

export async function offerPhotos(db: Firestore, caller: Caller, id: string): Promise<string[]> {
  await loadOffer(db, id, caller);
  const photos = (await db.get(`offerPhotos/${id}`))?.data.photos;
  return Array.isArray(photos) ? (photos as string[]) : [];
}

export async function offerAction(db: Firestore, caller: Caller, id: string, body: Record<string, unknown>, now: number): Promise<void> {
  const action = String(body.action);
  if (action !== 'cancel') requireAdmin(caller);
  await db.transaction(async (tx) => {
    const offer = await loadOffer(tx, id, caller);
    const need = (...from: OfferStatus[]) => {
      if (!from.includes(offer.status)) throw new ApiError(409, 'bad_state', '신청 상태가 이미 바뀌었습니다. 새로 확인해 주세요.');
    };
    const set = (patch: Partial<Offer>) => tx.merge(`offers/${id}`, { ...patch, updatedAtMs: now }, true);
    switch (action) {
      case 'cancel':
        if (offer.userEmail !== caller.email) throw new ApiError(404, 'not_found', '신청을 찾을 수 없습니다.');
        need('waiting', 'accepted');
        set({ status: 'cancelled' });
        tx.delete(`offerPhotos/${id}`);
        return;
      case 'accept': {
        need('waiting');
        const agreedPrice = offer.kind === '판매' ? Number(body.price) : 0;
        if (offer.kind === '판매' && !(Number.isInteger(agreedPrice) && agreedPrice >= 100 && agreedPrice <= 1_000_000))
          throw new ApiError(400, 'bad_price', '매입할 금액을 100원 이상으로 적어 주세요.');
        set({ status: 'accepted', agreedPrice, reply: text(body.reply, '안내', 300) });
        return;
      }
      case 'decline':
        need('waiting', 'accepted');
        set({ status: 'declined', reply: text(body.reply, '이유', 300) });
        tx.delete(`offerPhotos/${id}`);
        return;
      case 'receive':
        need('accepted');
        set({ status: 'received', receivedAtMs: now, receivedMonth: todayKst(now).slice(0, 7) });
        return;
      case 'undo_receive':
        need('received');
        set({ status: 'accepted', receivedAtMs: undefined, receivedMonth: undefined });
        return;
      case 'listed':
        need('received');
        set({ status: 'listed' });
        tx.delete(`offerPhotos/${id}`);
        return;
      default:
        throw new ApiError(400, 'bad_action', '알 수 없는 작업입니다.');
    }
  });
}

/** 탈퇴할 때 지울 문서. 동아리가 이미 받은 책의 기록은 거래 기록으로 남긴다. */
export async function studentDocs(db: Firestore, caller: Caller): Promise<string[]> {
  const offers = (await myOffers(db, caller)).filter((o) => o.status !== 'received' && o.status !== 'listed');
  return [`wishes/${caller.email}`, ...offers.flatMap((o) => [`offers/${o.id}`, `offerPhotos/${o.id}`])];
}
