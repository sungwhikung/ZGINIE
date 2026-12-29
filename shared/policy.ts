import type { Book, OfferStatus, Order, OrderStatus, ShopInfo, ShopSettings } from './types.ts';

export const SUBJECTS = ['국어', '수학', '영어', '과학', '사회/역사', '문학/교양'] as const;
export const GRADES = ['최상', '상', '중'] as const;

export const MAX_BOOKS_PER_ORDER = 8;
/** 입금하지 않은 채로 한 사람이 잡아 둘 수 있는 책 수 */
export const MAX_UNPAID_BOOKS = 8;
export const MAX_WISHES = 10;
export const MAX_OPEN_OFFERS = 5;
export const DEPOSIT_DEADLINE_DAYS = 3;
export const MAX_PICKUP_DAYS_AHEAD = 60;
const MIN_LEAD_DAYS = DEPOSIT_DEADLINE_DAYS + 1;
/** 이미 입금한 주문은 내일부터 받을 수 있다. */
export const PAID_LEAD_DAYS = 1;

export const DEFAULT_SETTINGS: ShopSettings = {
  bankName: '',
  accountNumber: '',
  accountHolder: '',
  pickupPlace: '4층 행복공간',
  pickupTime: '점심시간',
  closedDates: [],
  transferEnabled: true,
};

/** 계좌번호가 없거나 관리자가 꺼 두었으면 주문을 받지 않는다. */
export function shopInfo(saved: Partial<ShopSettings>): ShopInfo {
  const s = { ...DEFAULT_SETTINGS, ...saved };
  return { pickupPlace: s.pickupPlace, pickupTime: s.pickupTime, open: s.transferEnabled && !!s.accountNumber };
}

export const STATUS_LABEL: Record<OrderStatus, string> = {
  awaiting_deposit: '입금 대기',
  paid: '수령 대기',
  picked_up: '수령 완료',
  refund_requested: '환불 요청',
  refunded: '환불 완료',
  cancelled: '취소됨',
};

export const OFFER_LABEL: Record<OfferStatus, string> = {
  waiting: '검토 중',
  accepted: '가져와 주세요',
  received: '책 받음',
  listed: '책방에 올림',
  declined: '받지 않음',
  cancelled: '취소됨',
};

/** 책을 계속 잡고 있는 주문 상태 */
export const OPEN_STATUSES: OrderStatus[] = [
  'awaiting_deposit',
  'paid',
  'refund_requested',
];

// ---------------------------------------------------------------- 날짜 (모두 한국 시간)

const DAY = 86_400_000;
const KST = 9 * 3_600_000;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

export function todayKst(now: number): string {
  return new Date(now + KST).toISOString().slice(0, 10);
}

export function isValidYmd(ymd: unknown): ymd is string {
  if (typeof ymd !== 'string' || !YMD.test(ymd)) return false;
  const t = Date.parse(`${ymd}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === ymd;
}

export function addDays(ymd: string, days: number): string {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

export function weekday(ymd: string): number {
  return new Date(`${ymd}T00:00:00Z`).getUTCDay();
}

/** 그날 0시(한국 시간)의 밀리초 */
export function startOfDayKst(ymd: string): number {
  return Date.parse(`${ymd}T00:00:00Z`) - KST;
}

export function isPickupDay(ymd: string, closedDates: string[], now: number, leadDays = MIN_LEAD_DAYS): boolean {
  if (!isValidYmd(ymd)) return false;
  const day = weekday(ymd);
  if (day === 0 || day === 6 || closedDates.includes(ymd)) return false;
  const today = todayKst(now);
  return ymd >= addDays(today, leadDays) && ymd <= addDays(today, MAX_PICKUP_DAYS_AHEAD);
}

export function firstPickupDay(closedDates: string[], now: number): string {
  const today = todayKst(now);
  for (let i = 1; i <= MAX_PICKUP_DAYS_AHEAD; i++) {
    const ymd = addDays(today, i);
    if (isPickupDay(ymd, closedDates, now)) return ymd;
  }
  return '';
}

/** 입금 마감일. 이 날이 끝날 때까지 입금해야 한다. */
export function depositDeadline(pickupDate: string): string {
  return addDays(pickupDate, -DEPOSIT_DEADLINE_DAYS);
}

export function depositExpiresAt(pickupDate: string): number {
  return startOfDayKst(addDays(depositDeadline(pickupDate), 1));
}

/** 학생이 직접 취소·환불할 수 있는 기간: 수령일 전날까지 */
export function canSelfRefund(pickupDate: string, now: number): boolean {
  return todayKst(now) < pickupDate;
}

/** 미입금·미수령 불이익: 1회 14일, 2회부터 학기 말까지 */
export function penaltyUntil(strikes: number, now: number): number {
  if (strikes <= 0) return 0;
  if (strikes === 1) return now + 14 * DAY;
  const today = todayKst(now);
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  if (month >= 3 && month <= 8) return startOfDayKst(`${year}-09-01`);
  return startOfDayKst(`${month >= 9 ? year + 1 : year}-03-01`);
}

// ---------------------------------------------------------------- 이전 버전 주문 읽기

export const LEGACY_STATUS: Record<string, OrderStatus> = {
  '입금 대기(예약중)': 'awaiting_deposit',
  '입금 완료(수령 대기)': 'paid',
  '수령 완료': 'picked_up',
  취소됨: 'cancelled',
  // 온라인 결제를 시험하던 때의 상태. 테스트 결제라 실제로 받은 돈은 없다.
  pending_payment: 'awaiting_deposit',
  confirming: 'awaiting_deposit',
  refunding: 'refund_requested',
};

/** 이전 GINIE는 책 한 권이 주문 하나였다. 새 형식으로 바꿔서 읽는다. */
export function normalizeOrder(id: string, raw: Record<string, unknown>): Order {
  const status = (LEGACY_STATUS[String(raw.status)] ?? raw.status) as OrderStatus;
  if (Array.isArray(raw.items)) return { ...(raw as unknown as Order), id, status };
  const pickupDate = isValidYmd(raw.pickupDate) ? raw.pickupDate : '';
  const price = Number(raw.price) || 0;
  const createdAtMs = Number(raw.createdAtMs) || 0;
  return {
    id,
    buyerEmail: String(raw.buyerEmail ?? ''),
    buyerUid: '',
    studentId: String(raw.studentId ?? ''),
    buyerName: String(raw.depositor ?? ''),
    items: [{ bookId: String(raw.bookId ?? ''), title: String(raw.bookTitle ?? ''), price }],
    bookIds: raw.bookId ? [String(raw.bookId)] : [],
    total: price,
    status,
    pickupDate,
    pickupPlace: '4층 행복공간 · 점심시간',
    createdAtMs,
    updatedAtMs: Number(raw.updatedAtMs) || createdAtMs,
    expiresAtMs: pickupDate ? depositExpiresAt(pickupDate) : 0,
    depositNotifiedAtMs: Number(raw.depositNotifiedAtMs) || undefined,
    refundAccount: raw.refundAccount ? String(raw.refundAccount) : undefined,
    closeReason: raw.closeReason ? String(raw.closeReason) : undefined,
    legacy: true,
  };
}

// ---------------------------------------------------------------- 책 찾기

const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** 띄어 쓴 낱말이 모두 들어 있으면 찾은 것으로 본다. ‘수학 정석’으로 「수학의 정석」을 찾는다. */
export function matchesBook(book: Pick<Book, 'title' | 'author' | 'subject' | 'isbn'>, q: string): boolean {
  const words = q.split(/\s+/).map(squash).filter(Boolean);
  const hay = squash(`${book.title} ${book.author} ${book.subject} ${book.isbn ?? ''}`);
  return words.length > 0 && words.every((w) => hay.includes(w));
}

// ---------------------------------------------------------------- 표시

export function won(n: number): string {
  return `${Math.round(n || 0).toLocaleString('ko-KR')}원`;
}

export function discountRate(book: Pick<Book, 'price' | 'originalPrice'>): number {
  const { price, originalPrice } = book;
  return originalPrice > price ? Math.round(((originalPrice - price) / originalPrice) * 100) : 0;
}

/** 오늘과 내일은 말로, 그 밖에는 날짜로 */
export function nearDate(ymd: string, now: number): string {
  const today = todayKst(now);
  return ymd === today ? '오늘' : ymd === addDays(today, 1) ? '내일' : koreanDate(ymd);
}

/** 구글 캘린더에 하루 일정으로 넣는 주소. 학교 계정에 그대로 저장된다. */
export function calendarUrl(order: Pick<Order, 'pickupDate' | 'pickupPlace' | 'items' | 'id'>): string {
  const day = (ymd: string) => ymd.replace(/-/g, '');
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: 'GINIE 책 받는 날',
    dates: `${day(order.pickupDate)}/${day(addDays(order.pickupDate, 1))}`,
    location: order.pickupPlace,
    details: `${order.items.map((i) => i.title).join(', ')}\n주문번호 ${order.id}`,
  });
  return `https://calendar.google.com/calendar/render?${params}`;
}

export function koreanDate(ymd: string): string {
  if (!isValidYmd(ymd)) return '날짜 미정';
  const [, m, d] = ymd.split('-').map(Number);
  return `${m}월 ${d}일 (${'일월화수목금토'[weekday(ymd)]})`;
}
