import { useState } from 'react';
import { errorMessage } from '../lib/firebase.ts';
import { useStore } from '../lib/store.tsx';
import { useUi } from '../lib/ui.tsx';

/** 찾는 책으로 적어 두는 버튼. 책이 올라오면 홈과 내 정보에 보인다. */
export function WishButton({ q, className = 'btn btn-primary' }: { q: string; className?: string }) {
  const { wishes, saveWish, checkingAccount, requireLogin } = useStore();
  const { toast } = useUi();
  const [busy, setBusy] = useState(false);
  const word = q.trim().slice(0, 60);
  const saved = wishes.some((w) => w.q === word);

  async function save() {
    if (!requireLogin()) return;
    setBusy(true);
    try {
      await saveWish(word);
      toast('적어 두었습니다. 들어오면 홈과 내 정보에 표시됩니다.');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <button type="button" className={className} disabled={busy || saved || !word || checkingAccount} onClick={() => void save()}>
      {saved ? '찾는 책에 적어 둠' : '들어오면 알려 주세요'}
    </button>
  );
}
