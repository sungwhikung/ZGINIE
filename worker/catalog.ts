import { shopInfo } from '../shared/policy.ts';
import type { Catalog as CatalogData } from '../shared/types.ts';
import type { Env } from './env.ts';
import { Firestore, type Doc } from './firestore.ts';

/**
 * 누구나 보는 데이터(책, 배너, 위클리, 판매자 정보)를 한곳에 모아 둔다.
 * 방문자마다 Firestore를 읽으면 무료 한도(하루 5만 건)가 금방 차므로, 바뀐 문서만 다시 읽는다.
 */
const COLLECTIONS = { books: 100, banners: 20, articles: 10 } as const;
const BUSINESS = 'settings/business';
const SHOP = 'settings/main';
const SETTINGS = [BUSINESS, SHOP];
/** 저장하는 형식이 바뀌면 올린다. 배포한 뒤 처음 볼 때 전부 다시 읽는다. */
const VERSION = 2;
/** Firebase 콘솔에서 직접 고친 내용도 이 시간이 지나면 반영된다. */
const TTL_MS = 3 * 3_600_000;
const RETRY_MS = 60_000;

export const CATALOG_PATH = /^(?:(?:books|banners|articles)\/[\w-]{1,100}|settings\/(?:business|main))$/;
const DATA_IMAGE = /^data:(image\/(?:webp|jpeg|png|gif));base64,([A-Za-z0-9+/=]+)$/;

/** Durable Object 저장소에서 쓰는 만큼만 */
export interface Storage {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(keys: string[]): Promise<unknown>;
  list(options: { prefix: string }): Promise<Map<string, unknown>>;
}

async function hash(text: string): Promise<string> {
  const buf = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...buf.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export class Catalog {
  private docs: Map<string, Doc> | null = null;
  private loadedAt = 0;
  private retryAt = 0;
  private body: { etag: string; text: string } | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly storage: Storage,
    private readonly db: () => Pick<Firestore, 'list' | 'getAll'>,
    private readonly now: () => number = Date.now,
  ) {}

  /** 읽고 쓰는 순서가 섞여 옛 내용이 남지 않도록 한 번에 하나씩 처리한다. */
  private serial<T>(job: () => Promise<T>): Promise<T> {
    const run = this.queue.then(job, job);
    this.queue = run.catch(() => {});
    return run;
  }

  private async restore(): Promise<void> {
    if (this.docs) return;
    const meta = await this.storage.get<{ loadedAt: number; version?: number }>('meta');
    if (!meta) return;
    const rows = await this.storage.list({ prefix: 'd:' });
    this.docs = new Map([...rows].map(([k, v]) => [k.slice(2), v as Doc]));
    this.loadedAt = meta.version === VERSION ? meta.loadedAt : -Infinity;
  }

  /** 사진은 목록에서 빼고 주소로 바꾼다. 내용이 바뀌면 주소도 바뀌어 브라우저가 오래 저장해도 된다. */
  private async store(path: string, raw: Doc): Promise<Doc> {
    // 누구나 받는 목록이라 계좌번호가 든 설정은 공개할 항목만 골라 둔다.
    if (path === SHOP) raw = { ...shopInfo(raw) };
    const images = new Map<string, string>();
    const swap = async (field: string, value: unknown) => {
      if (typeof value !== 'string' || !DATA_IMAGE.test(value)) return value;
      images.set(`i:${path}/${field}`, value);
      return `/api/image/${path}/${field}?v=${await hash(value)}`;
    };
    const doc: Doc = {};
    for (const [k, v] of Object.entries(raw)) {
      if (k === 'photos' && v && typeof v === 'object') {
        const photos: Doc = {};
        for (const [slot, image] of Object.entries(v)) photos[slot] = await swap(slot, image);
        doc.photos = photos;
      } else doc[k] = await swap(k, v);
    }
    // 주문번호는 공개하지 않고, 주문이 잡고 있다는 사실만 남긴다.
    if (path.startsWith('books/')) doc.orderId = raw.orderId ? 'held' : '';

    const old = [...(await this.storage.list({ prefix: `i:${path}/` })).keys()].filter((k) => !images.has(k));
    if (old.length) await this.storage.delete(old);
    for (const [key, image] of images) await this.storage.put(key, image);
    await this.storage.put(`d:${path}`, doc);
    return doc;
  }

  private async drop(path: string): Promise<void> {
    const images = [...(await this.storage.list({ prefix: `i:${path}/` })).keys()];
    for (const key of [`d:${path}`, ...images]) await this.storage.delete([key]);
  }

  private async reload(): Promise<void> {
    const db = this.db();
    const next = new Map<string, Doc>();
    for (const [name, pageSize] of Object.entries(COLLECTIONS))
      for await (const { id, data } of db.list(name, pageSize)) next.set(`${name}/${id}`, await this.store(`${name}/${id}`, { ...data, id }));
    for (const [i, snap] of (await db.getAll(SETTINGS)).entries())
      if (snap) next.set(SETTINGS[i]!, await this.store(SETTINGS[i]!, snap.data));

    const before = this.docs ?? new Map<string, Doc>();
    for (const path of before.keys()) if (!next.has(path)) await this.drop(path);
    this.docs = next;
    this.body = null;
    this.loadedAt = this.now();
    await this.storage.put('meta', { loadedAt: this.loadedAt, version: VERSION });
  }

  /** 다시 읽지 못하면 가지고 있던 목록을 계속 보여 준다. */
  private async ensure(): Promise<void> {
    await this.restore();
    const now = this.now();
    if (this.docs && (now - this.loadedAt < TTL_MS || now < this.retryAt)) return;
    try {
      await this.reload();
    } catch (err) {
      this.retryAt = now + RETRY_MS;
      if (!this.docs) throw err;
      console.error('목록을 다시 읽지 못해 저장해 둔 것을 보여 줍니다', err);
    }
  }

  async snapshot(): Promise<{ etag: string; text: string }> {
    return this.serial(async () => {
      await this.ensure();
      if (!this.body) {
        const rows = (name: string) => [...this.docs!].filter(([p]) => p.startsWith(`${name}/`)).map(([, d]) => d);
        const data = {
          books: rows('books'),
          banners: rows('banners'),
          articles: rows('articles'),
          business: this.docs!.get(BUSINESS) ?? {},
          shop: this.docs!.get(SHOP) ?? shopInfo({}),
        } as unknown as CatalogData;
        const text = JSON.stringify(data);
        this.body = { etag: `"${await hash(text)}"`, text };
      }
      return this.body;
    });
  }

  /** 바뀐 문서만 다시 읽는다. 지워진 문서는 목록에서 뺀다. */
  async patch(paths: string[]): Promise<void> {
    await this.serial(async () => {
      await this.restore();
      if (!this.docs) return; // 아직 만든 적이 없으면 다음에 볼 때 전부 읽는다.
      const list = [...new Set(paths)];
      try {
        const snaps = await this.db().getAll(list);
        for (const [i, path] of list.entries()) {
          const snap = snaps[i];
          if (snap) this.docs.set(path, await this.store(path, SETTINGS.includes(path) ? snap.data : { ...snap.data, id: snap.id }));
          else {
            this.docs.delete(path);
            await this.drop(path);
          }
        }
      } catch (err) {
        // 무엇이 바뀌었는지 놓쳤으니 다음 방문 때 전부 다시 읽게 한다.
        this.loadedAt = -Infinity;
        await this.storage.put('meta', { loadedAt: 0 });
        throw err;
      } finally {
        this.body = null;
      }
    });
  }

  async handle(req: Request): Promise<Response> {
    const { pathname } = new URL(req.url);
    if (req.method === 'POST') {
      await this.patch(((await req.json()) as { paths: string[] }).paths);
      return new Response(null, { status: 204 });
    }
    if (pathname === '/api/catalog') {
      const { etag, text } = await this.snapshot();
      const headers = { ETag: etag, 'Cache-Control': 'no-cache', 'Content-Type': 'application/json; charset=utf-8' };
      // Cloudflare가 압축하면서 약한 ETag(W/)로 바꾸므로 값만 비교한다.
      if (req.headers.get('If-None-Match')?.includes(etag)) return new Response(null, { status: 304, headers });
      return new Response(text, { headers });
    }
    const image = await this.storage.get<string>(`i:${pathname.slice('/api/image/'.length)}`);
    const [, type, base64] = DATA_IMAGE.exec(image ?? '') ?? [];
    if (!type || !base64) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
    return new Response(
      Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)),
      { headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' } },
    );
  }
}

/** 전 세계에 하나만 떠서 목록을 들고 있는 Durable Object */
export class CatalogStore {
  private readonly catalog: Catalog;
  constructor(state: { storage: Storage }, env: Env) {
    this.catalog = new Catalog(state.storage, () => new Firestore(env));
  }
  fetch(req: Request): Promise<Response> {
    return this.catalog.handle(req);
  }
}

export function catalogFetch(env: Env, req: Request): Promise<Response> {
  return env.CATALOG.get(env.CATALOG.idFromName('main')).fetch(req);
}

/** 화면에 보이는 문서를 바꾼 뒤에 부른다. 실패해도 원래 작업은 이미 끝났으므로 기록만 남긴다. */
export async function catalogChanged(env: Env, paths: Iterable<string>): Promise<void> {
  const list = [...paths];
  if (!list.length) return;
  try {
    const res = await catalogFetch(env, new Request('https://catalog/patch', { method: 'POST', body: JSON.stringify({ paths: list }) }));
    if (!res.ok) throw new Error(`catalog ${res.status}`);
  } catch (err) {
    console.error('목록을 갱신하지 못했습니다', list, err);
  }
}
