import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, type Auth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore';
import type { PublicConfig } from '../../shared/types.ts';

export interface Backend {
  config: PublicConfig;
  auth: Auth;
  db: Firestore;
}

let backend: Backend | null = null;

/** 배포 직후처럼 서버가 잠깐 흔들릴 때를 위해 간격을 늘려 가며 다시 시도한다. */
export async function retry<T>(job: () => Promise<T>, waits = [500, 1500, 4000]): Promise<T> {
  for (const wait of waits) {
    try {
      return await job();
    } catch {
      await new Promise((done) => setTimeout(done, wait));
    }
  }
  return job();
}

/** 서버가 알려 준 설정으로 Firebase를 켠다. 설정 전이면 null. */
export async function connect(): Promise<Backend | null> {
  const config = await retry(async () => {
    const res = await fetch('/api/config');
    if (!res.ok) throw new Error(`config ${res.status}`);
    return (await res.json()) as PublicConfig;
  });
  if (!config.firebase) return null;
  const app = initializeApp(config.firebase);
  const auth = getAuth(app);
  auth.languageCode = 'ko';
  const db = getFirestore(app);
  if (config.emulator) {
    connectAuthEmulator(auth, config.emulator.auth, { disableWarnings: true });
    connectFirestoreEmulator(db, config.emulator.firestoreHost, config.emulator.firestorePort);
  }
  backend = { config, auth, db };
  return backend;
}

export function getBackend(): Backend {
  if (!backend) throw new Error('아직 서버에 연결되지 않았습니다.');
  return backend;
}

export class RequestError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** 공개 목록이 바뀌었을 만한 요청이 끝나면 알린다. */
export const changes = new EventTarget();
const CHANGES_CATALOG = /^(?:orders|articles|catalog)\b/;

/** 관리자가 Firestore에 직접 저장한 문서를 공개 목록에 반영한다. */
export const publish = (...paths: string[]) => post('catalog/refresh', { paths });

/** 로그인 정보를 붙여 우리 서버를 부른다. */
export async function post<T = { ok: true }>(path: string, body: Record<string, unknown> = {}): Promise<T> {
  const token = await getBackend().auth.currentUser?.getIdToken();
  let res: Response;
  try {
    res = await fetch(`/api/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  } catch {
    throw new RequestError('network', '인터넷 연결을 확인하고 다시 시도해 주세요.');
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: { code: string; message: string } }) | null;
  // 이미 팔린 책을 주문하려다 실패했을 때도 목록이 낡은 것이므로 다시 읽는다.
  if (CHANGES_CATALOG.test(path)) changes.dispatchEvent(new Event('catalog'));
  if (!res.ok || !data)
    throw new RequestError(data?.error?.code ?? 'server_error', data?.error?.message ?? '서버에서 문제가 생겼습니다.');
  return data;
}

export function errorMessage(err: unknown): string {
  if (err instanceof RequestError) return err.message;
  const code = (err as { code?: string } | null)?.code ?? '';
  if (code === 'permission-denied') return '권한이 없습니다. 다시 로그인해 주세요.';
  if (code === 'unavailable') return '인터넷 연결을 확인하고 다시 시도해 주세요.';
  return '처리하지 못했습니다. 잠시 후 다시 시도해 주세요.';
}
