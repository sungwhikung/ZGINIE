// firestore.rules를 Firebase에 게시한다. FIREBASE_SERVICE_ACCOUNT 비밀키를 쓴다.
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export async function deployRules(sa, source, fetch = globalThis.fetch) {
  const now = Math.floor(Date.now() / 1000);
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 600,
  })}`;
  const signature = createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');

  const call = async (what, url, init) => {
    const res = await fetch(url, init);
    const body = await res.json().catch(() => ({}));
    if (!res.ok && !(init.optional && res.status === 404))
      throw new Error(`${what} 실패 (${res.status}): ${body.error?.message ?? body.error_description ?? ''}`);
    return res.ok ? body : null;
  };

  const { access_token } = await call('서비스 계정 로그인', 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
  });
  const api = 'https://firebaserules.googleapis.com/v1';
  const project = `projects/${sa.project_id}`;
  const release = `${project}/releases/cloud.firestore`;
  const headers = { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' };

  const before = await call('현재 규칙 조회', `${api}/${release}`, { headers, optional: true });
  const { name: rulesetName } = await call('규칙 올리기', `${api}/${project}/rulesets`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ source: { files: [{ name: 'firestore.rules', content: source }] } }),
  });
  if (before)
    await call('규칙 게시', `${api}/${release}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ release: { name: release, rulesetName } }),
    });
  else await call('규칙 게시', `${api}/${project}/releases`, { method: 'POST', headers, body: JSON.stringify({ name: release, rulesetName }) });
  return { before: before?.rulesetName ?? null, after: rulesetName };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT 비밀키가 없습니다.');
    let sa;
    try {
      sa = JSON.parse(raw);
    } catch {
      throw new Error('FIREBASE_SERVICE_ACCOUNT가 JSON이 아닙니다.');
    }
    const { before, after } = await deployRules(sa, readFileSync('firestore.rules', 'utf8'));
    console.log(`보안 규칙을 게시했습니다: ${after}`);
    console.log(before ? `바로 전 규칙: ${before} (Firebase 콘솔 → Firestore → 규칙 기록에서 되돌릴 수 있습니다)` : '이전 규칙은 없었습니다.');
  } catch (err) {
    console.error(`::error title=보안 규칙::${err.message}`);
    process.exit(1);
  }
}
