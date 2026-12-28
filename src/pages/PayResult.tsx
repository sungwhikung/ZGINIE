import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { koreanDate, won } from '../../shared/policy.ts';
import { LoginGate, PageHead } from '../components/Layout.tsx';
import { errorMessage, post, RequestError } from '../lib/firebase.ts';
import { useStore } from '../lib/store.tsx';

type State = 'working' | 'paid' | 'confirming' | { error: string; retry: boolean };

/** 토스 결제창이 성공하면 돌아오는 곳. 여기서 서버에 승인을 요청해야 결제가 끝난다. */
export function PayDonePage() {
  return (
    <div className="wrap page narrow-page">
      <LoginGate reason="로그인하면 결제를 마무리합니다">
        <Done />
      </LoginGate>
    </div>
  );
}

function Done() {
  const { orders } = useStore();
  const [params] = useSearchParams();
  const tossOrderId = params.get('orderId') ?? '';
  const paymentKey = params.get('paymentKey') ?? '';
  const amount = Number(params.get('amount'));
  const id = tossOrderId.split('_')[0] ?? '';
  const [state, setState] = useState<State>('working');
  const order = orders?.find((o) => o.id === id);

  useEffect(() => {
    post<{ status: 'paid' | 'confirming' }>('payments/confirm', { orderId: tossOrderId, paymentKey, amount }).then(
      (r) => setState(r.status),
      (err: unknown) =>
        setState({
          error: errorMessage(err),
          retry: err instanceof RequestError && ['payment_failed', 'network', 'server_error'].includes(err.code),
        }),
    );
  }, [tossOrderId, paymentKey, amount]);

  const paid = state === 'paid' || order?.status === 'paid';

  if (paid)
    return (
      <div className="result">
        <PageHead title="결제를 마쳤습니다" />
        {order && (
          <>
            <p className="result-when">
              <mark>{koreanDate(order.pickupDate)}</mark>
              <br />
              {order.pickupPlace}
            </p>
            <p>학번과 이름을 말하면 책을 드립니다.</p>
            <section className="panel pay-order">
              <ul>
                {order.items.map((i) => (
                  <li key={i.bookId}>
                    <span>{i.title}</span>
                    <span>{won(i.price)}</span>
                  </li>
                ))}
              </ul>
              <p className="total">
                <span>{order.payLabel ?? '결제 금액'}</span>
                <strong>{won(order.total)}</strong>
              </p>
            </section>
          </>
        )}
        <div className="modal-actions center">
          {order?.receiptUrl && (
            <a className="btn btn-line" href={order.receiptUrl} target="_blank" rel="noreferrer">
              영수증
            </a>
          )}
          <Link className="btn btn-primary" to="/my">
            주문 내역 보기
          </Link>
        </div>
      </div>
    );

  if (state === 'working')
    return (
      <div className="result">
        <PageHead title="결제를 확인하고 있습니다" />
        <p>이 화면을 닫지 말고 잠시만 기다려 주세요.</p>
      </div>
    );

  if (state === 'confirming')
    return (
      <div className="result">
        <PageHead title="결제사의 확인을 기다리고 있습니다" />
        <p>몇 분 안에 자동으로 확인됩니다. 다시 결제하지 말고 주문 내역에서 결과를 봐 주세요.</p>
        <Link className="btn btn-primary" to="/my">
          주문 내역 보기
        </Link>
      </div>
    );

  return (
    <div className="result">
      <PageHead title="결제하지 못했습니다" />
      <p>{typeof state === 'object' ? state.error : ''}</p>
      <div className="modal-actions center">
        <Link className="btn btn-line" to="/my">
          주문 내역 보기
        </Link>
        {typeof state === 'object' && state.retry && (
          <Link className="btn btn-primary" to={`/pay/${id}`}>
            다시 결제하기
          </Link>
        )}
      </div>
    </div>
  );
}

export function PayFailPage() {
  const [params] = useSearchParams();
  const id = (params.get('orderId') ?? '').split('_')[0] ?? '';
  const cancelled = params.get('code') === 'PAY_PROCESS_CANCELED';
  return (
    <div className="wrap page narrow-page">
      <div className="result">
        <PageHead title={cancelled ? '결제를 취소했습니다' : '결제하지 못했습니다'} />
        <p>
          {cancelled
            ? '청구된 금액은 없습니다. 책은 15분 동안 잡아 두니 이어서 결제할 수 있습니다.'
            : '청구된 금액은 없습니다. 다른 카드나 결제 수단으로 다시 시도해 주세요.'}
        </p>
        <div className="modal-actions center">
          <Link className="btn btn-line" to="/my">
            주문 내역 보기
          </Link>
          {/^GN[\w-]+$/.test(id) && (
            <Link className="btn btn-primary" to={`/pay/${id}`}>
              다시 결제하기
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
