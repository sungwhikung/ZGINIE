import type { PublicConfig } from '../shared/types.ts';
import { requireAdmin, requireUser, type Caller } from './auth.ts';
import { adminEmails, firebaseWebConfig, type Env } from './env.ts';
import { Firestore } from './firestore.ts';
import { ApiError, json, readJson } from './http.ts';
import * as orders from './orders.ts';

function publicConfig(env: Env): PublicConfig {
  const tossClientKey = env.TOSS_SECRET_KEY ? (env.TOSS_CLIENT_KEY ?? '') : '';
  const [firestoreHost, firestorePort] = (env.FIRESTORE_EMULATOR_HOST ?? '').split(':');
  return {
    firebase: firebaseWebConfig(env),
    tossClientKey,
    schoolDomain: env.SCHOOL_DOMAIN,
    testMode: tossClientKey.startsWith('test_'),
    ...(firestoreHost && env.FIREBASE_AUTH_EMULATOR_HOST
      ? {
          emulator: {
            auth: `http://${env.FIREBASE_AUTH_EMULATOR_HOST}`,
            firestoreHost,
            firestorePort: Number(firestorePort),
          },
        }
      : {}),
  };
}

let syncedAdmins: string | null = null;

/** 관리자 목록은 비밀키에만 있다. Firestore 보안 규칙이 읽을 수 있게 비공개 문서에 맞춰 둔다. */
async function syncAdmins(env: Env, db: Firestore): Promise<void> {
  const admins = adminEmails(env);
  const key = admins.join();
  if (syncedAdmins === key) return;
  const current = (await db.get('system/access'))?.data.admins;
  if (!Array.isArray(current) || current.join() !== key)
    await db.commit([{ op: 'merge', path: 'system/access', data: { admins } }]);
  syncedAdmins = key;
}

async function toggleLike(db: Firestore, caller: Caller, articleId: string): Promise<{ liked: boolean }> {
  return db.transaction(async (tx) => {
    const [article, user] = await tx.getAll([`articles/${articleId}`, `users/${caller.email}`]);
    if (!article) throw new ApiError(404, 'not_found', '기사를 찾을 수 없습니다.');
    const prev = Array.isArray(user?.data.likedArticles) ? (user.data.likedArticles as string[]) : [];
    const liked = !prev.includes(articleId);
    tx.merge(`users/${caller.email}`, {
      email: caller.email,
      likedArticles: liked ? [...prev, articleId] : prev.filter((x) => x !== articleId),
    });
    tx.merge(`articles/${articleId}`, { likes: Math.max(0, Number(article.data.likes ?? 0) + (liked ? 1 : -1)) }, true);
    return { liked };
  });
}

async function deleteAccount(db: Firestore, caller: Caller): Promise<void> {
  const active = await db.query('orders', [
    ['buyerEmail', 'EQUAL', caller.email],
    [
      'status',
      'IN',
      [
        'pending_payment',
        'confirming',
        'awaiting_deposit',
        'paid',
        'refund_requested',
        'refunding',
        '입금 대기(예약중)',
        '입금 완료(수령 대기)',
      ],
    ],
  ]);
  if (active.length) throw new ApiError(409, 'has_orders', '진행 중인 주문이 끝난 뒤에 탈퇴할 수 있습니다.');
  await db.commit([{ op: 'delete', path: `users/${caller.email}` }]);
  await db.deleteAuthUser(caller.uid);
}

async function api(req: Request, env: Env, path: string): Promise<Response> {
  if (req.method === 'GET' && path === '/api/config') return json(publicConfig(env));
  if (req.method !== 'POST') throw new ApiError(404, 'not_found', '없는 주소입니다.');

  const db = new Firestore(env);
  const ctx: orders.Ctx = { env, db, now: Date.now() };

  if (path === '/api/webhooks/toss') {
    await orders.handleWebhook(ctx, await readJson(req));
    return json({ ok: true });
  }

  const caller = await requireUser(req, env);
  const body = await readJson(req);
  const [, , group = '', arg = '', action = ''] = path.split('/').map(decodeURIComponent);

  switch (path) {
    case '/api/session':
      await syncAdmins(env, db);
      return json({ admin: caller.admin });
    case '/api/orders':
      return json({ order: await orders.createOrder(ctx, caller, body) });
    case '/api/payments/prepare':
      return json(await orders.preparePayment(ctx, caller, body));
    case '/api/payments/confirm':
      return json(await orders.confirmOrder(ctx, caller, body));
    case '/api/me/delete':
      await deleteAccount(db, caller);
      return json({ ok: true });
  }
  if (group === 'orders' && action === 'cancel') {
    await orders.cancelByBuyer(ctx, caller, arg, body);
    return json({ ok: true });
  }
  if (group === 'orders' && action === 'deposit') {
    await orders.notifyDeposit(ctx, caller, arg);
    return json({ ok: true });
  }
  if (group === 'orders' && action === 'admin') {
    requireAdmin(caller);
    await orders.adminAction(ctx, arg, body);
    return json({ ok: true });
  }
  if (group === 'articles' && action === 'like' && /^[\w-]{1,100}$/.test(arg)) return json(await toggleLike(db, caller, arg));
  if (group === 'restrictions' && action === 'clear' && /^[\w.+-]+@[\w.-]+$/.test(arg)) {
    requireAdmin(caller);
    await db.commit([{ op: 'delete', path: `restrictions/${arg}` }]);
    return json({ ok: true });
  }
  throw new ApiError(404, 'not_found', '없는 주소입니다.');
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(req.url);
    try {
      return await api(req, env, pathname);
    } catch (err) {
      if (err instanceof ApiError) return json({ error: { code: err.code, message: err.message } }, err.status);
      console.error(req.method, pathname, err);
      return json({ error: { code: 'server_error', message: '서버에서 문제가 생겼습니다. 잠시 후 다시 시도해 주세요.' } }, 500);
    }
  },

  async scheduled(event: { scheduledTime: number }, env: Env): Promise<void> {
    if (!firebaseWebConfig(env)) return;
    // 입금 마감은 하루 단위라 한 시간에 한 번만 확인해 무료 읽기 한도를 아낀다.
    const deposits = new Date(event.scheduledTime).getUTCMinutes() < 5;
    await orders.sweep({ env, db: new Firestore(env), now: Date.now() }, { deposits });
  },
};
