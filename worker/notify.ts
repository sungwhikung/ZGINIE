import type { Env } from './env.ts';

/**
 * 동아리 디스코드 채널로 알림을 보낸다. 비밀키를 넣지 않았으면 아무것도 하지 않는다.
 * 채널에 여러 사람이 있을 수 있으니 이름, 학번, 계좌는 절대 넣지 않는다.
 */
export async function notify(env: Env, message: string, tab = 'orders'): Promise<boolean> {
  if (!env.DISCORD_WEBHOOK_URL) return false;
  try {
    const res = await fetch(env.DISCORD_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'GINIE', content: `${message}\n${env.SITE_URL}/admin/${tab}`, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) console.error('알림을 보내지 못했습니다', res.status);
    return res.ok;
  } catch (err) {
    console.error('알림을 보내지 못했습니다', err);
    return false;
  }
}
