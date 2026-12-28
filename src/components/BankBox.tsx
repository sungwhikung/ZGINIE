import { useStore } from '../lib/store.tsx';
import { useUi } from '../lib/ui.tsx';

export function BankBox() {
  const { settings } = useStore();
  const { toast } = useUi();
  if (!settings.accountNumber) return <p className="note warn">입금 계좌가 아직 등록되지 않았습니다. 동아리에 문의해 주세요.</p>;
  const copy = () =>
    navigator.clipboard.writeText(`${settings.bankName} ${settings.accountNumber}`).then(
      () => toast('계좌번호를 복사했습니다.'),
      () => toast('복사하지 못했습니다. 계좌번호를 직접 적어 주세요.', 'error'),
    );
  return (
    <div className="bank">
      <div>
        <small>
          {settings.bankName} · 예금주 {settings.accountHolder}
        </small>
        <strong>{settings.accountNumber}</strong>
      </div>
      <button type="button" className="btn btn-line btn-small" onClick={copy}>
        복사
      </button>
    </div>
  );
}
