import type { Env } from './env.ts';

/** https://docs.tosspayments.com/reference 의 Payment 객체 중 쓰는 필드만 */
export interface TossPayment {
  paymentKey: string;
  orderId: string;
  status:
    | 'READY'
    | 'IN_PROGRESS'
    | 'WAITING_FOR_DEPOSIT'
    | 'DONE'
    | 'CANCELED'
    | 'PARTIAL_CANCELED'
    | 'ABORTED'
    | 'EXPIRED';
  totalAmount: number;
  balanceAmount: number;
  method?: string | null;
  approvedAt?: string | null;
  card?: { number?: string } | null;
  easyPay?: { provider?: string } | null;
  receipt?: { url?: string } | null;
}

export class TossError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function call(env: Env, path: string, init?: { body: unknown; idempotencyKey: string }): Promise<TossPayment> {
  if (!env.TOSS_SECRET_KEY) throw new Error('TOSS_SECRET_KEY 비밀키가 없습니다.');
  const res = await fetch((env.TOSS_API_BASE ?? 'https://api.tosspayments.com') + path, {
    method: init ? 'POST' : 'GET',
    headers: {
      Authorization: `Basic ${btoa(`${env.TOSS_SECRET_KEY}:`)}`,
      ...(init ? { 'Content-Type': 'application/json', 'Idempotency-Key': init.idempotencyKey } : {}),
    },
    body: init ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(25_000),
  });
  const body = (await res.json().catch(() => ({}))) as TossPayment & { code?: string; message?: string };
  if (!res.ok) throw new TossError(body.code ?? 'UNKNOWN', body.message ?? '결제사 응답 오류', res.status);
  return body;
}

export const getPayment = (env: Env, paymentKey: string) =>
  call(env, `/v1/payments/${encodeURIComponent(paymentKey)}`);

export const confirmPayment = (env: Env, p: { paymentKey: string; orderId: string; amount: number }) =>
  call(env, '/v1/payments/confirm', { body: p, idempotencyKey: `confirm-${p.orderId}` });

/**
 * 전액 취소. 같은 멱등키는 15일 동안 첫 응답(실패 포함)을 되돌려 주므로,
 * 환불을 새로 시도할 때마다 attemptKey 를 바꿔 넘긴다. 이미 취소된 결제는 토스가 거절해 이중 환불되지 않는다.
 */
export const cancelPayment = (env: Env, paymentKey: string, attemptKey: string, cancelReason: string) =>
  call(env, `/v1/payments/${encodeURIComponent(paymentKey)}/cancel`, {
    body: { cancelReason: cancelReason.slice(0, 200) },
    idempotencyKey: `cancel-${attemptKey}`,
  });

/** 영수증과 주문 내역에 보여 줄 결제 수단 이름 */
export function payLabel(p: TossPayment): string {
  if (p.easyPay?.provider) return p.easyPay.provider;
  if (p.card?.number) return `카드 (${p.card.number.slice(-4)})`;
  return p.method ?? '온라인 결제';
}
