import type { Inquiry } from '../../shared/types.ts';

const KEY = 'ginie-seen-replies';

function read(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(saved) ? (saved as string[]) : [];
  } catch {
    return [];
  }
}

const answered = (list: Inquiry[] | null, email: string) => (list ?? []).filter((i) => i.userEmail === email && i.reply);

/** 이 기기에서 아직 열어 보지 않은 답변 */
export function unseenReplies(list: Inquiry[] | null, email: string): Inquiry[] {
  const seen = read();
  return answered(list, email).filter((i) => !seen.includes(i.id));
}

export function markRepliesSeen(list: Inquiry[] | null, email: string): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(answered(list, email).map((i) => i.id)));
  } catch {
    // 저장할 수 없는 브라우저에서는 안내가 계속 보일 뿐이다.
  }
}
