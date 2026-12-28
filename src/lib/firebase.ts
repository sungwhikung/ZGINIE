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

/** 서버가 알려 준 설정으로 Firebase를 켠다. 설정 전이면 null. */
export async function connect(): Promise<Backend | null> {
  const res = await fetch('/api/config');
  if (!res.ok) throw new Error('config');
  const config = (await res.json()) as PublicConfig;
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
