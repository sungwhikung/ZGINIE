import { createVerify, generateKeyPairSync, sign } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { requireUser } from '../../worker/auth.ts';
import type { Env } from '../../worker/env.ts';
import { Firestore } from '../../worker/firestore.ts';
// @ts-expect-error 배포용 스크립트라 타입이 없다
import { checkSecrets } from '../../scripts/check-secrets.mjs';
// @ts-expect-error 배포용 스크립트라 타입이 없다
import { deployRules } from '../../scripts/deploy-rules.mjs';

const pair = () => generateKeyPairSync('rsa', { modulusLength: 2048 });
const google = pair();
const account = pair();
const serviceAccount = {
  client_email: 'sa@ginie-test.iam.gserviceaccount.com',
  private_key: account.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
  project_id: 'ginie-test',
};
const env = {
  SCHOOL_DOMAIN: 'pess.cnehs.kr',
  FIREBASE_WEB_CONFIG: JSON.stringify({ projectId: 'ginie-test' }),
  FIREBASE_SERVICE_ACCOUNT: JSON.stringify(serviceAccount),
  ADMIN_EMAILS: 'boss@pess.cnehs.kr',
} as Env;
const part = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

function idToken(claims: Record<string, unknown> = {}, key = google.privateKey, header: object = { alg: 'RS256', kid: 'k1' }) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${part(header)}.${part({
    iss: 'https://securetoken.google.com/ginie-test',
    aud: 'ginie-test',
    sub: 'u1',
    iat: now,
    exp: now + 3600,
    email: 'boss@pess.cnehs.kr',
    email_verified: true,
    ...claims,
  })}`;
  return `${body}.${sign('RSA-SHA256', Buffer.from(body), key).toString('base64url')}`;
}

const signedByAccount = (jwt: string) => {
  const [h, p, s] = jwt.split('.');
  return createVerify('RSA-SHA256').update(`${h}.${p}`).verify(account.publicKey, s!, 'base64url');
};

afterEach(() => vi.unstubAllGlobals());

describe('구글 로그인 토큰', () => {
  const login = (token: string) => {
    vi.stubGlobal('fetch', async () =>
      Response.json({ keys: [{ ...google.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' }] }),
    );
    return requireUser(new Request('https://x/', { headers: { Authorization: `Bearer ${token}` } }), env);
  };

  it('구글이 서명한 학교 계정만 받는다', async () => {
    expect(await login(idToken())).toEqual({ uid: 'u1', email: 'boss@pess.cnehs.kr', admin: true });
  });

  it.each([
    ['다른 키로 서명', () => idToken({}, pair().privateKey)],
    ['서명 없음', () => `${idToken({}, google.privateKey, { alg: 'none' }).split('.').slice(0, 2).join('.')}.`],
    ['다른 프로젝트', () => idToken({ aud: 'other', iss: 'https://securetoken.google.com/other' })],
    ['만료', () => idToken({ exp: 1 })],
  ])('%s → 거절', async (_, token) => {
    await expect(login(token())).rejects.toMatchObject({ status: 401 });
  });

  it.each([{ email: 'boss@gmail.com' }, { email: 'x@evil-pess.cnehs.kr' }, { email_verified: false }])('%o → 거절', async (claims) => {
    await expect(login(idToken(claims))).rejects.toMatchObject({ status: 403 });
  });
});

it('서비스 계정으로 서명해 Firestore 토큰을 받는다', async () => {
  const seen: string[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      expect(signedByAccount((init.body as URLSearchParams).get('assertion')!)).toBe(true);
      return Response.json({ access_token: 'tok', expires_in: 3600 });
    }
    seen.push(url, new Headers(init.headers).get('Authorization')!);
    return Response.json([]);
  });
  expect(await new Firestore(env).get('books/a')).toBeNull();
  expect(seen).toEqual([
    'https://firestore.googleapis.com/v1/projects/ginie-test/databases/(default)/documents:batchGet',
    'Bearer tok',
  ]);
});

it('보안 규칙을 올리고 게시 대상을 새 규칙으로 바꾼다', async () => {
  const calls: string[] = [];
  const result = await deployRules(serviceAccount, 'rules', async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    calls.push(`${method} ${url.replace('https://', '')}`);
    if (url.includes('oauth2')) {
      expect(signedByAccount((init.body as URLSearchParams).get('assertion')!)).toBe(true);
      return Response.json({ access_token: 'tok' });
    }
    if (method === 'GET') return Response.json({ rulesetName: 'old' });
    if (method === 'PATCH') expect(JSON.parse(init.body as string).release.rulesetName).toBe('new');
    return Response.json({ name: 'new' });
  });
  expect(result).toEqual({ before: 'old', after: 'new' });
  const api = 'firebaserules.googleapis.com/v1/projects/ginie-test';
  expect(calls.slice(1)).toEqual([`GET ${api}/releases/cloud.firestore`, `POST ${api}/rulesets`, `PATCH ${api}/releases/cloud.firestore`]);
});

describe('비밀키 확인', () => {
  const good = {
    CLOUDFLARE_API_TOKEN: 'a',
    CLOUDFLARE_ACCOUNT_ID: 'b',
    FIREBASE_WEB_CONFIG: JSON.stringify({ apiKey: 'k', authDomain: 'd', projectId: 'ginie-test', appId: 'i' }),
    FIREBASE_SERVICE_ACCOUNT: JSON.stringify(serviceAccount),
    ADMIN_EMAILS: 'a@pess.cnehs.kr, b@pess.cnehs.kr',
  };
  const check = (patch: Record<string, string>) => checkSecrets({ ...good, ...patch }, 'pess.cnehs.kr');

  it('맞는 값은 통과하고 Cloudflare 키는 Worker에 넘기지 않는다', () => {
    const r = check({});
    expect([r.missing, r.errors]).toEqual([[], []]);
    expect(Object.keys(r.secrets)).not.toContain('CLOUDFLARE_API_TOKEN');
  });
  it('선택 비밀키는 없어도 되고, 있으면 Worker에 넘긴다', () => {
    const r = check({ DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/123/ab-C_d', KAKAO_REST_KEY: '0a'.repeat(16) });
    expect(r.errors).toEqual([]);
    expect(Object.keys(r.secrets)).toEqual(expect.arrayContaining(['DISCORD_WEBHOOK_URL', 'KAKAO_REST_KEY']));
  });
  it('빠진 것과 잘못된 것을 구분한다', () => {
    expect(check({ ADMIN_EMAILS: '' }).missing).toEqual(['ADMIN_EMAILS']);
    for (const bad of [
      { FIREBASE_WEB_CONFIG: '{apiKey:1}' },
      { ADMIN_EMAILS: 'a@gmail.com' },
      { DISCORD_WEBHOOK_URL: 'https://evil.test/api/webhooks/1/x' },
      { KAKAO_REST_KEY: 'KakaoAK abc' },
    ])
      expect(check(bad as unknown as Record<string, string>).errors.length).toBeGreaterThan(0);
  });
});
