import { useUi } from '../lib/ui.tsx';

/** 휴대폰에서는 공유 창을 열고, 지원하지 않으면 주소를 복사한다. */
export function ShareButton({ title }: { title: string }) {
  const { toast } = useUi();
  async function share() {
    const url = location.origin + location.pathname;
    try {
      if (navigator.share) return await navigator.share({ title, url });
      await navigator.clipboard.writeText(url);
      toast('주소를 복사했습니다.');
    } catch (err) {
      if ((err as Error).name !== 'AbortError') toast('공유하지 못했습니다. 주소창의 주소를 복사해 주세요.', 'error');
    }
  }
  return (
    <button type="button" className="text-btn" onClick={() => void share()}>
      공유하기
    </button>
  );
}
