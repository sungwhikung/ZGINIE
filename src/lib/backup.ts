import { collection, doc, getDoc, getDocs, writeBatch, type DocumentData } from 'firebase/firestore';
import { getBackend, publish } from './firebase.ts';

/** 개인정보가 없는 자료만 담는다. 주문, 회원, 문의는 넣지 않는다. */
const COLLECTIONS = ['books', 'bookPhotos', 'banners', 'articles'] as const;
const SETTINGS = ['main', 'business'] as const;
const MARK = 'ginie-backup';

type Rows = Record<string, DocumentData>;
interface Backup {
  kind: typeof MARK;
  savedAt: string;
  data: Record<string, Rows>;
}

export async function makeBackup(): Promise<Backup> {
  const { db } = getBackend();
  const data: Record<string, Rows> = {};
  for (const name of COLLECTIONS) data[name] = Object.fromEntries((await getDocs(collection(db, name))).docs.map((d) => [d.id, d.data()]));
  const settings = await Promise.all(SETTINGS.map((id) => getDoc(doc(db, `settings/${id}`))));
  data.settings = Object.fromEntries(settings.filter((s) => s.exists()).map((s) => [s.id, s.data()!]));
  return { kind: MARK, savedAt: new Date().toISOString(), data };
}

export function parseBackup(text: string): Backup {
  let file: Partial<Backup> | null = null;
  try {
    file = JSON.parse(text) as Partial<Backup>;
  } catch {
    // 아래에서 같은 말로 알린다.
  }
  if (file?.kind !== MARK || !file.data || typeof file.data !== 'object') throw new Error('GINIE 백업 파일이 아닙니다.');
  return file as Backup;
}

/** 백업에는 있는데 지금은 없는 것만 고른다. 지금 있는 자료는 덮어쓰지 않는다. */
export function missingRows(backup: Backup, current: Record<string, Set<string>>): [path: string, data: DocumentData][] {
  return COLLECTIONS.flatMap((name) =>
    Object.entries(backup.data[name] ?? {})
      .filter(([id, row]) => /^[\w-]{1,100}$/.test(id) && !current[name]?.has(id) && row && typeof row === 'object')
      .map(([id, row]): [string, DocumentData] => [
        `${name}/${id}`,
        // 주문이 잡고 있던 책은 이미 팔렸을 수 있으니 판매 완료로 되살린다.
        name === 'books' && row.orderId ? { ...row, orderId: '', status: '판매 완료' } : row,
      ]),
  );
}

export async function restoreBackup(text: string): Promise<number> {
  const backup = parseBackup(text);
  const { db } = getBackend();
  const current: Record<string, Set<string>> = {};
  for (const name of COLLECTIONS) current[name] = new Set((await getDocs(collection(db, name))).docs.map((d) => d.id));
  const rows = missingRows(backup, current);
  // 사진이 커서 한 번에 조금씩 저장한다.
  for (let i = 0; i < rows.length; i += 10) {
    const batch = writeBatch(db);
    for (const [path, data] of rows.slice(i, i + 10)) batch.set(doc(db, path), data);
    await batch.commit();
  }
  const visible = rows.map(([path]) => path).filter((p) => !p.startsWith('bookPhotos/'));
  for (let i = 0; i < visible.length; i += 50) await publish(...visible.slice(i, i + 50));
  return visible.length;
}
