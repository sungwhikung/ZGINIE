import { projectId, type Env } from './env.ts';
import { b64urlDecode } from './auth.ts';

/**
 * Firestore REST API 클라이언트.
 * Cloudflare Worker에서는 firebase-admin이 돌아가지 않아 필요한 기능만 직접 구현한다.
 */

type Value = Record<string, unknown>;
export type Doc = Record<string, unknown>;

export interface Snapshot {
  id: string;
  data: Doc;
}

export type Write =
  | { op: 'create'; path: string; data: Doc }
  /** 주어진 필드만 바꾼다. undefined 는 필드 삭제. */
  | { op: 'merge'; path: string; data: Doc; mustExist?: boolean }
  | { op: 'delete'; path: string };

export class Conflict extends Error {}

function encode(v: unknown): Value {
  if (v === null) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encode) } };
  return { mapValue: { fields: encodeFields(v as Doc) } };
}

function encodeFields(data: Doc): Value {
  return Object.fromEntries(
    Object.entries(data)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, encode(v)]),
  );
}

function decode(v: Value): unknown {
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return v.booleanValue;
  if ('arrayValue' in v) return ((v.arrayValue as { values?: Value[] }).values ?? []).map(decode);
  if ('mapValue' in v) return decodeFields((v.mapValue as { fields?: Record<string, Value> }).fields);
  if ('timestampValue' in v) return v.timestampValue;
  return null;
}

function decodeFields(fields: Record<string, Value> = {}): Doc {
  return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, decode(v)]));
}

let tokenCache: { key: string; token: string; until: number } | null = null;

const b64url = (data: string | ArrayBuffer): string => {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

async function accessToken(env: Env): Promise<string> {
  if (env.FIRESTORE_EMULATOR_HOST) return 'owner';
  const raw = env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT 비밀키가 없습니다.');
  const sa = JSON.parse(raw) as { client_email: string; private_key: string };
  const now = Math.floor(Date.now() / 1000);
  if (tokenCache?.key === sa.client_email && tokenCache.until > now + 60) return tokenCache.token;

  const der = b64urlDecode(sa.private_key.replace(/-----[^-]+-----|\s/g, ''));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const unsigned = `${b64url('{"alg":"RS256","typ":"JWT"}')}.${b64url(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    }),
  )}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${b64url(sig)}`,
    }),
  });
  if (!res.ok) throw new Error(`서비스 계정 인증 실패 (${res.status})`);
  const body = (await res.json()) as { access_token: string; expires_in: number };
  tokenCache = { key: sa.client_email, token: body.access_token, until: now + body.expires_in };
  return body.access_token;
}

export class Firestore {
  private readonly base: string;
  private readonly root: string;

  constructor(private readonly env: Env) {
    this.root = `projects/${projectId(env)}/databases/(default)/documents`;
    const host = env.FIRESTORE_EMULATOR_HOST;
    this.base = `${host ? `http://${host}` : 'https://firestore.googleapis.com'}/v1/`;
  }

  private async call(url: string, body?: unknown): Promise<unknown> {
    const res = await fetch(this.base + url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${await accessToken(this.env)}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.ok) return res.json();
    const detail = (await res.text()).slice(0, 400);
    if (res.status === 409 || /ABORTED|ALREADY_EXISTS|FAILED_PRECONDITION/.test(detail)) throw new Conflict(detail);
    throw new Error(`Firestore ${res.status}: ${detail}`);
  }

  private name(path: string): string {
    return `${this.root}/${path}`;
  }

  /** paths 순서대로 돌려준다. 없는 문서는 null. */
  async getAll(paths: string[], transaction?: string): Promise<(Snapshot | null)[]> {
    if (!paths.length) return [];
    const rows = (await this.call(`${this.root}:batchGet`, {
      documents: [...new Set(paths)].map((p) => this.name(p)),
      transaction,
    })) as { found?: { name: string; fields?: Record<string, Value> } }[];
    const found = new Map(rows.flatMap((r) => (r.found ? [[r.found.name, r.found] as const] : [])));
    return paths.map((p) => {
      const d = found.get(this.name(p));
      return d ? { id: p.slice(p.lastIndexOf('/') + 1), data: decodeFields(d.fields) } : null;
    });
  }

  async get(path: string, transaction?: string): Promise<Snapshot | null> {
    return (await this.getAll([path], transaction))[0] ?? null;
  }

  /** 컬렉션 전체를 나눠서 읽는다. */
  async *list(collection: string, pageSize: number): AsyncGenerator<Snapshot> {
    let pageToken = '';
    do {
      const page = (await this.call(
        `${this.root}/${collection}?pageSize=${pageSize}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`,
      )) as { documents?: { name: string; fields?: Record<string, Value> }[]; nextPageToken?: string };
      for (const d of page.documents ?? []) yield { id: d.name.slice(d.name.lastIndexOf('/') + 1), data: decodeFields(d.fields) };
      pageToken = page.nextPageToken ?? '';
    } while (pageToken);
  }

  async query(
    collection: string,
    where: [field: string, op: 'EQUAL' | 'IN', value: unknown][],
    opts: { limit?: number; transaction?: string } = {},
  ): Promise<Snapshot[]> {
    const rows = (await this.call(`${this.root}:runQuery`, {
      transaction: opts.transaction,
      structuredQuery: {
        from: [{ collectionId: collection }],
        where: {
          compositeFilter: {
            op: 'AND',
            filters: where.map(([field, op, value]) => ({
              fieldFilter: { field: { fieldPath: field }, op, value: encode(value) },
            })),
          },
        },
        limit: opts.limit,
      },
    })) as { document?: { name: string; fields?: Record<string, Value> } }[];
    return rows.flatMap((r) =>
      r.document
        ? [{ id: r.document.name.slice(r.document.name.lastIndexOf('/') + 1), data: decodeFields(r.document.fields) }]
        : [],
    );
  }

  async commit(writes: Write[], transaction?: string): Promise<void> {
    await this.call(`${this.root}:commit`, {
      transaction,
      writes: writes.map((w) => {
        const name = this.name(w.path);
        if (w.op === 'delete') return { delete: name };
        if (w.op === 'create')
          return { update: { name, fields: encodeFields(w.data) }, currentDocument: { exists: false } };
        return {
          update: { name, fields: encodeFields(w.data) },
          updateMask: { fieldPaths: Object.keys(w.data) },
          ...(w.mustExist ? { currentDocument: { exists: true } } : {}),
        };
      }),
    });
  }

  /** 읽고-확인하고-쓰는 작업을 한 번에. 다른 요청과 겹치면 처음부터 다시 한다. */
  async transaction<T>(run: (tx: Tx) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const { transaction: id } = (await this.call(`${this.root}:beginTransaction`, {
        options: { readWrite: {} },
      })) as { transaction: string };
      const tx = new Tx(this, id);
      try {
        const result = await run(tx);
        await this.commit(tx.writes, id);
        return result;
      } catch (err) {
        if (err instanceof Conflict && attempt < 4) {
          await new Promise((r) => setTimeout(r, 40 * 2 ** attempt + Math.random() * 60));
          continue;
        }
        if (!(err instanceof Conflict)) await this.call(`${this.root}:rollback`, { transaction: id }).catch(() => {});
        throw err;
      }
    }
  }

  /** 회원 탈퇴 때 Firebase 로그인 계정도 지운다. */
  async deleteAuthUser(uid: string): Promise<void> {
    const pid = projectId(this.env);
    const host = this.env.FIREBASE_AUTH_EMULATOR_HOST;
    const base = host ? `http://${host}/identitytoolkit.googleapis.com` : 'https://identitytoolkit.googleapis.com';
    const res = await fetch(`${base}/v1/projects/${pid}/accounts:delete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await accessToken(this.env)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ localId: uid }),
    });
    if (!res.ok) throw new Error(`계정 삭제 실패 (${res.status})`);
  }
}

export class Tx {
  readonly writes: Write[] = [];
  constructor(
    private readonly db: Firestore,
    private readonly id: string,
  ) {}
  getAll(paths: string[]): Promise<(Snapshot | null)[]> {
    return this.db.getAll(paths, this.id);
  }
  get(path: string): Promise<Snapshot | null> {
    return this.db.get(path, this.id);
  }
  query(collection: string, where: [string, 'EQUAL' | 'IN', unknown][]): Promise<Snapshot[]> {
    return this.db.query(collection, where, { transaction: this.id });
  }
  create(path: string, data: Doc): void {
    this.writes.push({ op: 'create', path, data });
  }
  delete(path: string): void {
    this.writes.push({ op: 'delete', path });
  }
  merge(path: string, data: Doc, mustExist = false): void {
    this.writes.push({ op: 'merge', path, data, mustExist });
  }
}
