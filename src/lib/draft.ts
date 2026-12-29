/** 쓰던 글을 이 기기에 저장해 둔다. 화면을 닫거나 다른 메뉴를 눌러도 이어서 쓸 수 있다. */
const PREFIX = 'ginie-draft:';

export type Draft = Record<string, string>;

export function loadDraft(key: string): Draft | null {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(PREFIX + key) ?? 'null');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? (saved as Draft) : null;
  } catch {
    return null;
  }
}

export function saveDraft(key: string, draft: Draft): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(draft));
  } catch {
    // 저장 공간이 없으면 초안 없이 쓴다.
  }
}

export function clearDraft(key: string): void {
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {
    // 지울 것이 없다.
  }
}
