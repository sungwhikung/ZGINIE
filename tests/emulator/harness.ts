import type { Env } from '../../worker/env.ts';
import { Firestore, type Doc } from '../../worker/firestore.ts';
import worker from '../../worker/index.ts';

export const PROJECT = 'demo-ginie';
export const DOMAIN = 'pess.cnehs.kr';
export const STUDENT = `student@${DOMAIN}`;
export const OTHER = `other@${DOMAIN}`;
export const ADMIN = `admin@${DOMAIN}`;
const HOST = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080';

// ---------------------------------------------------------------- 가짜 토스 서버

interface FakePayment {
  paymentKey: string;
  orderId: string;
  status: string;
  totalAmount: number;
  balanceAmount: number;
  method: string;
}

/** 토스 API 중 승인·조회·취소만 흉내 낸다. mode 로 장애 상황을 만든다. */
export const toss = {
  payments: new Map<string, FakePayment>(),
  confirms: 0,
  cancels: 0,
  confirmMode: 'ok' as 'ok' | 'reject' | 'timeout_done' | 'timeout_unknown' | 'virtual_account',
  cancelMode: 'ok' as 'ok' | 'reject' | 'timeout_done',
  lookupDown: false,
  reset() {
    this.payments.clear();
    this.confirms = this.cancels = 0;
    this.confirmMode = this.cancelMode = 'ok';
    this.lookupDown = false;
  },
};

const fail = (status: number, code: string, message: string) => Response.json({ code, message }, { status });

async function fakeToss(req: Request): Promise<Response> {
  if (req.headers.get('Authorization') !== `Basic ${btoa('test_gsk_x:')}`) return fail(401, 'UNAUTHORIZED_KEY', '키 오류');
  const path = new URL(req.url).pathname;
  if (path === '/v1/payments/confirm') {
    toss.confirms++;
    const { paymentKey, orderId, amount } = (await req.json()) as { paymentKey: string; orderId: string; amount: number };
    if (toss.confirmMode === 'reject') return fail(403, 'REJECT_CARD_PAYMENT', '한도초과 혹은 잔액부족으로 결제에 실패했습니다.');
    if (toss.confirmMode === 'timeout_unknown') throw new TypeError('network');
    const status = toss.confirmMode === 'virtual_account' ? 'WAITING_FOR_DEPOSIT' : 'DONE';
    const p = { paymentKey, orderId, status, totalAmount: amount, balanceAmount: amount, method: '카드' };
    toss.payments.set(paymentKey, p);
    if (toss.confirmMode === 'timeout_done') throw new TypeError('network');
    return Response.json(p);
  }
  const [, , , key = '', action] = path.split('/');
  const p = toss.payments.get(decodeURIComponent(key));
  if (action === 'cancel') {
    toss.cancels++;
    if (toss.cancelMode === 'reject') return fail(400, 'NOT_CANCELABLE_PAYMENT', '취소할 수 없는 결제입니다.');
    if (!p) return fail(404, 'NOT_FOUND_PAYMENT', '없는 결제');
    if (p.status === 'CANCELED') return fail(400, 'ALREADY_CANCELED_PAYMENT', '이미 취소된 결제입니다.');
    p.status = 'CANCELED';
    p.balanceAmount = 0;
    if (toss.cancelMode === 'timeout_done') {
      toss.lookupDown = true;
      throw new TypeError('network');
    }
    return Response.json(p);
  }
  if (toss.lookupDown) throw new TypeError('network');
  return p ? Response.json(p) : fail(404, 'NOT_FOUND_PAYMENT', '없는 결제');
}

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const req = new Request(input as RequestInfo, init);
  return req.url.startsWith('http://toss.test/') ? fakeToss(req) : realFetch(input, init);
};

// ---------------------------------------------------------------- 서버 호출

export const env: Env = {
  SCHOOL_DOMAIN: DOMAIN,
  FIREBASE_WEB_CONFIG: JSON.stringify({ projectId: PROJECT, apiKey: 'x' }),
  ADMIN_EMAILS: ADMIN,
  TOSS_CLIENT_KEY: 'test_gck_x',
  TOSS_SECRET_KEY: 'test_gsk_x',
  FIRESTORE_EMULATOR_HOST: HOST,
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  TOSS_API_BASE: 'http://toss.test',
};

export const db = new Firestore(env);

const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

export function token(email: string, claims: Record<string, unknown> = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const base = { iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, sub: `uid-${email}`, iat: now - 5, exp: now + 3600 };
  return `${enc({ alg: 'none' })}.${enc({ ...base, email, email_verified: true, ...claims })}.`;
}

export async function call(path: string, body: unknown, email: string | null = STUDENT, claims = {}) {
  const res = await worker.fetch(
    new Request(`https://ginie.test/api/${path}`, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: email ? { Authorization: `Bearer ${token(email, claims)}` } : {},
    }),
    env,
  );
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

export async function clear(): Promise<void> {
  await realFetch(`http://${HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
}

export const read = async (path: string): Promise<Doc | null> => (await db.get(path))?.data ?? null;
export const write = (path: string, data: Doc) => db.commit([{ op: 'merge', path, data }]);
