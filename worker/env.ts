export interface Env {
  SCHOOL_DOMAIN: string;
  FIREBASE_WEB_CONFIG?: string;
  FIREBASE_SERVICE_ACCOUNT?: string;
  TOSS_CLIENT_KEY?: string;
  TOSS_SECRET_KEY?: string;
  ADMIN_EMAILS?: string;
  /** 아래 세 개는 로컬 개발(.dev.vars)과 테스트에서만 쓴다. */
  FIRESTORE_EMULATOR_HOST?: string;
  FIREBASE_AUTH_EMULATOR_HOST?: string;
  TOSS_API_BASE?: string;
}

export function firebaseWebConfig(env: Env): Record<string, string> | null {
  if (!env.FIREBASE_WEB_CONFIG) return null;
  try {
    return JSON.parse(env.FIREBASE_WEB_CONFIG) as Record<string, string>;
  } catch {
    return null;
  }
}

export function projectId(env: Env): string {
  const id = firebaseWebConfig(env)?.projectId;
  if (!id) throw new Error('FIREBASE_WEB_CONFIG 에 projectId 가 없습니다.');
  return id;
}

export function adminEmails(env: Env): string[] {
  return (env.ADMIN_EMAILS ?? '')
    .split(/[\s,;]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .sort();
}
