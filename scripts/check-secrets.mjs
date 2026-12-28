// GitHub 비밀키가 다 있는지, 모양이 맞는지 확인하고 Worker에 올릴 secrets.json을 만든다.
// 값은 절대 출력하지 않는다. 틀린 점은 비밀키 이름과 고치는 방법으로만 알려 준다.
import { appendFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const REQUIRED = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'FIREBASE_WEB_CONFIG', 'FIREBASE_SERVICE_ACCOUNT', 'ADMIN_EMAILS'];
const OPTIONAL = ['DISCORD_WEBHOOK_URL', 'KAKAO_REST_KEY'];
const WORKER = ['FIREBASE_WEB_CONFIG', 'FIREBASE_SERVICE_ACCOUNT', 'ADMIN_EMAILS', ...OPTIONAL];

export function checkSecrets(env, schoolDomain) {
  const get = (k) => (env[k] ?? '').trim();
  const missing = REQUIRED.filter((k) => !get(k));
  const errors = [];

  const json = (k, fields) => {
    if (!get(k)) return null;
    let value;
    try {
      value = JSON.parse(get(k));
    } catch {
      errors.push(`${k}: JSON이 아닙니다. 중괄호 { 부터 } 까지 통째로 넣어 주세요.`);
      return null;
    }
    const absent = fields.filter((f) => !value?.[f]);
    if (absent.length) errors.push(`${k}: ${absent.join(', ')} 항목이 없습니다.`);
    return value;
  };
  const web = json('FIREBASE_WEB_CONFIG', ['apiKey', 'authDomain', 'projectId', 'appId']);
  const sa = json('FIREBASE_SERVICE_ACCOUNT', ['client_email', 'private_key', 'project_id']);
  if (web?.projectId && sa?.project_id && web.projectId !== sa.project_id)
    errors.push('FIREBASE_WEB_CONFIG와 FIREBASE_SERVICE_ACCOUNT가 서로 다른 Firebase 프로젝트의 것입니다.');

  const emails = get('ADMIN_EMAILS').toLowerCase().split(/[\s,;]+/).filter(Boolean);
  if (get('ADMIN_EMAILS') && emails.some((e) => !e.endsWith(`@${schoolDomain}`)))
    errors.push(`ADMIN_EMAILS: @${schoolDomain} 주소만 쉼표로 이어 적어 주세요.`);

  if (get('DISCORD_WEBHOOK_URL') && !/^https:\/\/(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(get('DISCORD_WEBHOOK_URL')))
    errors.push('DISCORD_WEBHOOK_URL: https://discord.com/api/webhooks/ 로 시작하는 주소를 통째로 넣어 주세요.');
  if (get('KAKAO_REST_KEY') && !/^[\da-zA-Z]{20,64}$/.test(get('KAKAO_REST_KEY')))
    errors.push('KAKAO_REST_KEY: 카카오 개발자 사이트의 REST API 키만 넣어 주세요.');

  const secrets = Object.fromEntries(WORKER.filter((k) => get(k)).map((k) => [k, get(k)]));
  return { missing, errors, secrets };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { missing, errors, secrets } = checkSecrets(process.env, 'pess.cnehs.kr');
  const lines = [];
  if (missing.length) lines.push('### 아직 배포하지 않았습니다', '', '저장소 Settings → Secrets and variables → Actions에 아래 비밀키를 넣고 다시 실행해 주세요.', '', ...missing.map((k) => `- \`${k}\``));
  if (errors.length) lines.push('### 비밀키를 고쳐 주세요', '', ...errors.map((e) => `- ${e}`));
  if (!lines.length) lines.push('비밀키를 모두 확인했습니다.');
  for (const k of OPTIONAL) if (!process.env[k]?.trim()) lines.push(`- 선택 기능이 꺼져 있습니다: \`${k}\``);
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
  if (errors.length) process.exit(1);
  const ready = missing.length === 0;
  if (ready) writeFileSync('secrets.json', JSON.stringify(secrets), { mode: 0o600 });
  else console.log(`::warning title=배포 안 함::비밀키가 없습니다: ${missing.join(', ')}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `ready=${ready}\n`);
}
