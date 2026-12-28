import { adminEmails, projectId, type Env } from './env.ts';
import { ApiError } from './http.ts';

const CERTS = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

export interface Caller {
  uid: string;
  email: string;
  admin: boolean;
}

interface Claims {
  iss?: string;
  aud?: string;
  sub?: string;
  exp?: number;
  iat?: number;
  email?: string;
  email_verified?: boolean;
}

let keyCache: { keys: (JsonWebKey & { kid?: string })[]; until: number } | null = null;

export function b64urlDecode(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function decodePart<T>(part: string): T {
  return JSON.parse(new TextDecoder().decode(b64urlDecode(part))) as T;
}

async function googleKey(kid: string): Promise<CryptoKey> {
  const now = Date.now();
  if (!keyCache || keyCache.until < now || !keyCache.keys.some((k) => k.kid === kid)) {
    const res = await fetch(CERTS);
    if (!res.ok) throw new ApiError(503, 'auth_unavailable', '로그인 확인 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    const { keys } = (await res.json()) as { keys: (JsonWebKey & { kid?: string })[] };
    const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1] ?? 3600);
    keyCache = { keys, until: now + maxAge * 1000 };
  }
  const jwk = keyCache.keys.find((k) => k.kid === kid);
  if (!jwk) throw new Error('unknown kid');
  return crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
}

async function verifiedClaims(token: string, env: Env): Promise<Claims> {
  const [h, p, s] = token.split('.');
  if (!h || !p || s === undefined) throw new Error('malformed');
  const header = decodePart<{ alg?: string; kid?: string }>(h);
  // 에뮬레이터 토큰은 서명이 없다. 이 변수는 배포 환경에 절대 설정하지 않는다.
  if (!env.FIREBASE_AUTH_EMULATOR_HOST) {
    if (header.alg !== 'RS256' || !header.kid) throw new Error('bad alg');
    const ok = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      await googleKey(header.kid),
      b64urlDecode(s),
      new TextEncoder().encode(`${h}.${p}`),
    );
    if (!ok) throw new Error('bad signature');
  }
  return decodePart<Claims>(p);
}

export async function requireUser(req: Request, env: Env): Promise<Caller> {
  const token = /^Bearer (.+)$/.exec(req.headers.get('Authorization') ?? '')?.[1];
  if (!token) throw new ApiError(401, 'login_required', '로그인이 필요합니다.');

  let claims: Claims;
  try {
    claims = await verifiedClaims(token, env);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(401, 'bad_token', '로그인이 만료되었습니다. 다시 로그인해 주세요.');
  }

  const pid = projectId(env);
  const now = Date.now() / 1000;
  if (
    claims.aud !== pid ||
    claims.iss !== `https://securetoken.google.com/${pid}` ||
    !claims.sub ||
    (claims.exp ?? 0) < now ||
    (claims.iat ?? Infinity) > now + 300
  ) {
    throw new ApiError(401, 'bad_token', '로그인이 만료되었습니다. 다시 로그인해 주세요.');
  }

  const email = (claims.email ?? '').toLowerCase();
  if (!claims.email_verified || !email.endsWith(`@${env.SCHOOL_DOMAIN.toLowerCase()}`)) {
    throw new ApiError(403, 'not_school', `학교 구글 계정(@${env.SCHOOL_DOMAIN})으로만 이용할 수 있습니다.`);
  }
  return { uid: claims.sub, email, admin: adminEmails(env).includes(email) };
}

export function requireAdmin(caller: Caller): void {
  if (!caller.admin) throw new ApiError(403, 'admin_only', '동아리 관리자만 할 수 있습니다.');
}
