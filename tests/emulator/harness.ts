import { Catalog, type Storage } from '../../worker/catalog.ts';
import type { Env } from '../../worker/env.ts';
import { Firestore, type Doc } from '../../worker/firestore.ts';
import worker from '../../worker/index.ts';

export const PROJECT = 'demo-ginie';
export const DOMAIN = 'pess.cnehs.kr';
export const STUDENT = `student@${DOMAIN}`;
export const OTHER = `other@${DOMAIN}`;
export const ADMIN = `admin@${DOMAIN}`;
const HOST = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080';

// ---------------------------------------------------------------- 저장소와 외부 서비스 흉내

/** Durable Object 저장소. 실제처럼 값은 복사해서 넣고 뺀다. */
export function memoryStorage(): Storage & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    get: async <T>(key: string) => structuredClone(data.get(key)) as T | undefined,
    put: async (key, value) => void data.set(key, structuredClone(value)),
    delete: async (keys) => keys.forEach((k) => data.delete(k)),
    list: async ({ prefix }) => new Map([...data].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k, structuredClone(v)])),
  };
}

let catalog: Catalog;
/** 디스코드로 보낸 내용 */
export const sent: string[] = [];
const pending: Promise<unknown>[] = [];
const wait = { waitUntil: (p: Promise<unknown>) => void pending.push(p) };
export const HOOK = 'https://discord.com/api/webhooks/1/x';

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url === HOOK) {
    sent.push((JSON.parse(String(init?.body)) as { content: string }).content);
    return new Response(null, { status: 204 });
  }
  if (url.startsWith('https://dapi.kakao.com/'))
    return Response.json({
      documents: url.endsWith('9788900000001')
        ? [{ title: '수학의 정석', authors: ['홍성대'], publisher: '성지출판', price: 18000, datetime: '2024-01-02T00:00:00.000+09:00', contents: '소개' }]
        : [],
    });
  return realFetch(input, init);
};

// ---------------------------------------------------------------- 서버 호출

export const env: Env = {
  SCHOOL_DOMAIN: DOMAIN,
  FIREBASE_WEB_CONFIG: JSON.stringify({ projectId: PROJECT, apiKey: 'x' }),
  ADMIN_EMAILS: ADMIN,
  SITE_URL: 'https://ginie.test',
  DISCORD_WEBHOOK_URL: HOOK,
  KAKAO_REST_KEY: 'k'.repeat(32),
  CATALOG: { idFromName: (n) => n, get: () => ({ fetch: (req) => catalog.handle(req) }) },
  ASSETS: { fetch: async () => new Response('', { status: 404 }) },
  FIRESTORE_EMULATOR_HOST: HOST,
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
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
    wait,
  );
  await Promise.all(pending.splice(0));
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

export const get = (path: string, headers: Record<string, string> = {}) =>
  worker.fetch(new Request(`https://ginie.test/api/${path}`, { headers }), env, wait);

export async function clear(): Promise<void> {
  catalog = new Catalog(memoryStorage(), () => db);
  sent.length = 0;
  await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
}

export const read = async (path: string): Promise<Doc | null> => (await db.get(path))?.data ?? null;
export const write = (path: string, data: Doc) => db.commit([{ op: 'merge', path, data }]);
