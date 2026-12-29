import type { PublicConfig } from '../shared/types.ts';
import { koreanDate, won } from '../shared/policy.ts';
import { requireAdmin, requireUser, type Caller } from './auth.ts';
import { CATALOG_PATH, catalogChanged, catalogFetch } from './catalog.ts';
import { adminEmails, firebaseWebConfig, type Env } from './env.ts';
import { Firestore } from './firestore.ts';
import { ApiError, json, readJson } from './http.ts';
import { lookupIsbn } from './isbn.ts';
import { notify } from './notify.ts';
import * as orders from './orders.ts';
import { withPreview } from './preview.ts';
import * as students from './students.ts';

export { CatalogStore } from './catalog.ts';

/** 응답을 보낸 뒤에도 알림이 끝날 때까지 기다리게 한다. */
interface Waiter {
  waitUntil(promise: Promise<unknown>): void;
}

function publicConfig(env: Env): PublicConfig {
  const [firestoreHost, firestorePort] = (env.FIRESTORE_EMULATOR_HOST ?? '').split(':');
  return {
    firebase: firebaseWebConfig(env),
    schoolDomain: env.SCHOOL_DOMAIN,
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
        'awaiting_deposit',
        'paid',
        'refund_requested',
        '입금 대기(예약중)',
        '입금 완료(수령 대기)',
      ],
    ],
  ]);
  if (active.length) throw new ApiError(409, 'has_orders', '진행 중인 주문이 끝난 뒤에 탈퇴할 수 있습니다.');
  const paths = [`users/${caller.email}`, ...(await students.studentDocs(db, caller))];
  await db.commit(paths.map((path) => ({ op: 'delete', path })));
  await db.deleteAuthUser(caller.uid);
}

async function api(req: Request, env: Env, path: string, wait: Waiter): Promise<Response> {
  if (req.method === 'GET' && path === '/api/config') return json(publicConfig(env));
  if (req.method === 'GET' && (path === '/api/catalog' || path.startsWith('/api/image/'))) return catalogFetch(env, req);
  if (req.method !== 'POST') throw new ApiError(404, 'not_found', '없는 주소입니다.');

  const db = new Firestore(env);
  const now = Date.now();
  const ctx: orders.Ctx = { db, now, touched: new Set() };
  const caller = await requireUser(req, env);
  // 책 신청에만 사진 두 장이 들어 있다.
  const body = await readJson(req, path === '/api/offers' ? 900_000 : undefined);
  const tell = (message: string, tab?: string) => wait.waitUntil(notify(env, message, tab));
  try {
    return json(await route(path, { env, db, ctx, caller, body, now, tell }));
  } finally {
    await catalogChanged(env, ctx.touched);
  }
}

interface Call {
  env: Env;
  db: Firestore;
  ctx: orders.Ctx;
  caller: Caller;
  body: Record<string, unknown>;
  now: number;
  tell: (message: string, tab?: string) => void;
}

const OK = { ok: true };

async function route(path: string, { env, db, ctx, caller, body, now, tell }: Call): Promise<unknown> {
  switch (path) {
    case '/api/session': {
      await syncAdmins(env, db);
      const [wishes, acceptedOffers] = await Promise.all([
        students.getWishes(db, caller.email),
        students.countAccepted(db, caller.email),
      ]);
      return { admin: caller.admin, wishes, acceptedOffers };
    }
    case '/api/me/delete':
      await deleteAccount(db, caller);
      return OK;
    case '/api/orders': {
      const order = await orders.createOrder(ctx, caller, body);
      tell(`새 예약: ${order.items.length}권 ${won(order.total)}`);
      return { order };
    }
    case '/api/inquiries':
      await students.createInquiry(db, caller, body, now);
      tell('새 1:1 문의가 들어왔습니다.', 'inquiries');
      return OK;
    case '/api/wishes':
      return { wishes: await students.saveWish(db, caller, body, now) };
    case '/api/wishes/popular':
      return { wishes: await students.popularWishes(db, caller) };
    case '/api/offers': {
      const offer = await students.createOffer(db, caller, body, now);
      tell(`새 책 ${offer.kind} 신청: 「${offer.title}」`, 'offers');
      return { offer };
    }
    case '/api/offers/mine':
      return { offers: await students.myOffers(db, caller) };
    case '/api/offers/list':
      return { offers: await students.listOffers(db, caller, body) };
    case '/api/offers/bought':
      return { offers: await students.boughtOffers(db, caller, body.month) };
    case '/api/isbn':
      requireAdmin(caller);
      return { book: await lookupIsbn(env, body.isbn) };
    case '/api/catalog/refresh': {
      requireAdmin(caller);
      const paths = Array.isArray(body.paths) ? body.paths : [];
      for (const p of paths) if (typeof p === 'string' && CATALOG_PATH.test(p)) ctx.touched.add(p);
      return OK;
    }
    case '/api/notify/test':
      requireAdmin(caller);
      if (!env.DISCORD_WEBHOOK_URL)
        throw new ApiError(400, 'no_key', '알림 주소가 아직 없습니다. README의 ‘디스코드 알림’을 보고 넣어 주세요.');
      if (!(await notify(env, '알림이 잘 연결되었습니다.')))
        throw new ApiError(502, 'notify_failed', '디스코드에 보내지 못했습니다. 웹훅 주소를 다시 확인해 주세요.');
      return OK;
  }

  const [, , group = '', arg = '', action = ''] = path.split('/').map(decodeURIComponent);
  switch (`${group}/${action}`) {
    case 'orders/cancel': {
      const order = await orders.cancelByBuyer(ctx, caller, arg, body);
      if (order.status === 'refund_requested') tell(`환불 요청: ${won(order.total)}`);
      return OK;
    }
    case 'orders/deposit': {
      const order = await orders.notifyDeposit(ctx, caller, arg);
      if (order) tell(`입금했다고 알려 왔습니다: ${won(order.total)}. 통장을 확인해 주세요.`);
      return OK;
    }
    case 'orders/reschedule': {
      const order = await orders.rescheduleByBuyer(ctx, caller, arg, body);
      tell(`수령일 변경: ${order.items.length}권, ${koreanDate(order.pickupDate)}`);
      return OK;
    }
    case 'orders/admin':
      requireAdmin(caller);
      await orders.adminAction(ctx, caller, arg, body);
      return OK;
    case 'orders/logs':
      requireAdmin(caller);
      return { logs: await orders.orderLogs(db, arg) };
    case 'offers/photos':
      return { photos: await students.offerPhotos(db, caller, arg) };
    case 'offers/action':
      await students.offerAction(db, caller, arg, body, now);
      return OK;
    case 'articles/like':
      if (!/^[\w-]{1,100}$/.test(arg)) break;
      ctx.touched.add(`articles/${arg}`);
      return toggleLike(db, caller, arg);
    case 'restrictions/clear':
      requireAdmin(caller);
      if (!/^[\w.+-]+@[\w.-]+$/.test(arg)) break;
      await db.commit([{ op: 'delete', path: `restrictions/${arg}` }]);
      return OK;
  }
  throw new ApiError(404, 'not_found', '없는 주소입니다.');
}

/** 한국 시간 아침 8시 */
const SUMMARY_HOUR_UTC = 23;

export default {
  async fetch(req: Request, env: Env, wait: Waiter): Promise<Response> {
    const { pathname } = new URL(req.url);
    if (!pathname.startsWith('/api/')) return withPreview(req, env);
    try {
      return await api(req, env, pathname, wait);
    } catch (err) {
      if (err instanceof ApiError) return json({ error: { code: err.code, message: err.message } }, err.status);
      console.error(req.method, pathname, err);
      return json({ error: { code: 'server_error', message: '서버에서 문제가 생겼습니다. 잠시 후 다시 시도해 주세요.' } }, 500);
    }
  },

  async scheduled(event: { scheduledTime: number }, env: Env): Promise<void> {
    if (!firebaseWebConfig(env)) return;
    const ctx: orders.Ctx = { db: new Firestore(env), now: event.scheduledTime, touched: new Set() };
    try {
      await orders.sweep(ctx);
    } finally {
      await catalogChanged(env, ctx.touched);
    }
    if (env.DISCORD_WEBHOOK_URL && new Date(event.scheduledTime).getUTCHours() === SUMMARY_HOUR_UTC) {
      const summary = await orders.morningSummary(ctx);
      if (summary) await notify(env, summary);
    }
  },
};
