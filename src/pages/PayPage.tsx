import { loadTossPayments, type TossPaymentsWidgets } from '@tosspayments/tosspayments-sdk';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { won } from '../../shared/policy.ts';
import { Empty, LoginGate, PageHead } from '../components/Layout.tsx';
import { errorMessage, post, RequestError } from '../lib/firebase.ts';
import { useStore } from '../lib/store.tsx';
import { useUi } from '../lib/ui.tsx';

interface Prepared {
  tossOrderId: string;
  amount: number;
  orderName: string;
  customerKey: string;
  customerName: string;
  customerEmail: string;
  expiresAtMs: number;
}

export function PayPage() {
  return (
    <div className="wrap page narrow-page">
      <PageHead title="결제하기" />
      <LoginGate reason="로그인하면 결제를 이어서 할 수 있습니다">
        <Pay />
      </LoginGate>
    </div>
  );
}

function Pay() {
  const { orderId = '' } = useParams();
  const { config, orders } = useStore();
  const { toast } = useUi();
  const navigate = useNavigate();
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [widgets, setWidgets] = useState<TossPaymentsWidgets | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const clientKey = config?.tossClientKey ?? '';
  const order = orders?.find((o) => o.id === orderId);

  useEffect(() => {
    let cancelled = false;
    let cleanup = () => {};
    (async () => {
      const p = await post<Prepared>('payments/prepare', { orderId });
      if (cancelled) return;
      setPrepared(p);
      const toss = await loadTossPayments(clientKey);
      const w = toss.widgets({ customerKey: p.customerKey });
      await w.setAmount({ currency: 'KRW', value: p.amount });
      if (cancelled) return;
      const [methods, agreement] = await Promise.all([
        w.renderPaymentMethods({ selector: '#toss-methods', variantKey: 'DEFAULT' }),
        w.renderAgreement({ selector: '#toss-agreement', variantKey: 'AGREEMENT' }),
      ]);
      cleanup = () => {
        void methods.destroy();
        void agreement.destroy();
      };
      if (cancelled) cleanup();
      else setWidgets(w);
    })().catch((err: unknown) => {
      if (cancelled) return;
      console.error('결제창 준비 실패', err);
      setError(err instanceof RequestError ? err.message : '결제 화면을 불러오지 못했습니다. 새로고침하거나 동아리에 알려 주세요.');
    });
    return () => {
      cancelled = true;
      cleanup();
    };
  }, [orderId, clientKey]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const left = prepared ? Math.max(0, Math.floor((prepared.expiresAtMs - now) / 1000)) : 0;

  async function pay() {
    if (!widgets || !prepared) return;
    setBusy(true);
    try {
      await widgets.requestPayment({
        orderId: prepared.tossOrderId,
        orderName: prepared.orderName,
        customerName: prepared.customerName,
        customerEmail: prepared.customerEmail,
        successUrl: `${location.origin}/pay/done`,
        failUrl: `${location.origin}/pay/fail`,
      });
    } catch (err) {
      const { code, message } = err as { code?: string; message?: string };
      if (code !== 'USER_CANCEL') toast(message || '결제를 시작하지 못했습니다.', 'error');
      setBusy(false);
    }
  }

  async function cancel() {
    try {
      await post(`orders/${orderId}/cancel`);
      toast('주문을 취소했습니다.');
      navigate('/cart');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  if (error)
    return (
      <Empty title="결제할 수 없습니다">
        <p>{error}</p>
        <Link className="btn btn-primary" to="/my">
          주문 내역 보기
        </Link>
      </Empty>
    );

  return (
    <>
      {config?.testMode && <p className="note warn">테스트 결제입니다. 실제로 돈이 나가지 않습니다.</p>}
      <section className="panel pay-order">
        <ul>
          {order?.items.map((i) => (
            <li key={i.bookId}>
              <span>{i.title}</span>
              <span>{won(i.price)}</span>
            </li>
          ))}
        </ul>
        <p className="total">
          <span>결제할 금액</span>
          <strong>{prepared ? won(prepared.amount) : ''}</strong>
        </p>
      </section>
      <section className="panel toss-panel">
        {!widgets && <p className="loading">결제 수단을 불러오는 중</p>}
        <div id="toss-methods" />
        <div id="toss-agreement" />
      </section>
      <button className="btn btn-primary btn-wide" onClick={() => void pay()} disabled={!widgets || busy || !left}>
        {prepared ? `${won(prepared.amount)} 결제하기` : '결제하기'}
      </button>
      {prepared && (
        <p className="hint pay-timer">
          {left
            ? `책을 ${Math.floor(left / 60)}분 ${String(left % 60).padStart(2, '0')}초 동안 잡아 두었습니다.`
            : '결제 시간이 지났습니다. 다시 주문해 주세요.'}{' '}
          <button className="text-btn" onClick={() => void cancel()}>
            주문 취소
          </button>
        </p>
      )}
    </>
  );
}
