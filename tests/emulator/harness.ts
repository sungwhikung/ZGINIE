import type { Env } from '../../worker/env.ts';
import { Firestore, type Doc } from '../../worker/firestore.ts';
import worker from '../../worker/index.ts';

export const PROJECT = 'demo-ginie';
export const DOMAIN = 'pess.cnehs.kr';
export const STUDENT = `student@${DOMAIN}`;
export const OTHER = `other@${DOMAIN}`;
export const ADMIN = `admin@${DOMAIN}`;
const HOST = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080';

// ---------------------------------------------------------------- 서버 호출

export const env: Env = {
  SCHOOL_DOMAIN: DOMAIN,
  FIREBASE_WEB_CONFIG: JSON.stringify({ projectId: PROJECT, apiKey: 'x' }),
  ADMIN_EMAILS: ADMIN,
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
  );
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

export async function clear(): Promise<void> {
  await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
}

export const read = async (path: string): Promise<Doc | null> => (await db.get(path))?.data ?? null;
export const write = (path: string, data: Doc) => db.commit([{ op: 'merge', path, data }]);
