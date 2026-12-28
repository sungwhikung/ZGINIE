import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import {
  MAX_BOOKS_PER_ORDER,
  depositDeadline,
  firstPickupDay,
  isPickupDay,
  koreanDate,
  todayKst,
  won,
} from '../../shared/policy.ts';
import type { Book, Order, PayMethod } from '../../shared/types.ts';
import { Cover } from '../components/Book.tsx';
import { Empty, LoginGate, PageHead } from '../components/Layout.tsx';
import { PickupCalendar } from '../components/PickupCalendar.tsx';
import { errorMessage, post } from '../lib/firebase.ts';
import { useStore } from '../lib/store.tsx';
import { useUi } from '../lib/ui.tsx';

export function CartPage() {
  return (
    <div className="wrap page">
      <PageHead title="장바구니" />
      <LoginGate reason="로그인하면 장바구니를 볼 수 있습니다">
        <Cart />
      </LoginGate>
    </div>
  );
}

function Cart() {
  const { books, profile, settings, config, restriction, saveProfile, toggleCart } = useStore();
  const { toast } = useUi();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const only = params.get('only');

  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const cardOn = settings.cardEnabled && !!config?.tossClientKey;
  const bankOn = settings.transferEnabled && !!settings.accountNumber;
  const [chosen, setChosen] = useState<PayMethod | null>(null);
  const method: PayMethod = chosen ?? (cardOn ? 'card' : 'transfer');
  const [pickedDate, setPickedDate] = useState('');
  const [busy, setBusy] = useState(false);

  const inCart = (profile?.cart ?? []).flatMap((id) => books?.find((b) => b.id === id) ?? []);
  const ready = books !== null;

  // '바로 구매'로 들어오면 그 책만 고른 상태로 시작한다.
  useEffect(() => {
    if (only && ready && profile) setExcluded(new Set(profile.cart.filter((id) => id !== only)));
    // eslint-disable-next-line -- 처음 들어왔을 때 한 번만 적용한다.
  }, [only, ready]);

  if (!books || !profile) return <p className="loading">불러오는 중</p>;
  if (!inCart.length)
    return (
      <Empty title="담은 책이 없습니다">
        <Link className="btn btn-primary" to="/books">
          책 고르러 가기
        </Link>
      </Empty>
    );

  const buyable = inCart.filter((b) => b.status === '판매중');
  const selected = buyable.filter((b) => !excluded.has(b.id));
  const total = selected.reduce((sum, b) => sum + b.price, 0);
  const now = Date.now();
  const date = isPickupDay(pickedDate, method, settings.closedDates, now)
    ? pickedDate
    : firstPickupDay(method, settings.closedDates, now);
  const blocked = restriction && restriction.blockedUntilMs > now ? restriction : null;
  const tooMany = selected.length > MAX_BOOKS_PER_ORDER;

  const toggle = (book: Book) =>
    setExcluded((prev) => {
      const next = new Set(prev);
      if (!next.delete(book.id)) next.add(book.id);
      return next;
    });

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    try {
      const { order } = await post<{ order: Order }>('orders', {
        bookIds: selected.map((b) => b.id),
        method,
        pickupDate: date,
        studentId: String(f.get('studentId')),
        buyerName: String(f.get('buyerName')),
      });
      const bought = new Set(order.bookIds);
      await saveProfile({ cart: profile!.cart.filter((id) => !bought.has(id)) }).catch(() => {});
      if (method === 'card') navigate(`/pay/${order.id}`);
      else {
        toast('예약했습니다. 마감일까지 입금해 주세요.');
        navigate('/my');
      }
    } catch (err) {
      toast(errorMessage(err), 'error');
      setBusy(false);
    }
  }

  return (
    <form className="checkout" onSubmit={submit}>
      <div className="checkout-main">
        <section className="panel">
          <h2>담은 책</h2>
          <ul className="cart-list">
            {inCart.map((b) => {
              const ok = b.status === '판매중';
              return (
                <li key={b.id} className={ok ? '' : 'off'}>
                  <input
                    type="checkbox"
                    disabled={!ok}
                    checked={ok && !excluded.has(b.id)}
                    onChange={() => toggle(b)}
                    aria-label={`${b.title} 선택`}
                  />
                  <Link to={`/books/${b.id}`} className="mini-cover" tabIndex={-1} aria-hidden="true">
                    <Cover book={b} />
                  </Link>
                  <div>
                    <Link to={`/books/${b.id}`}>{b.title}</Link>
                    <small>{ok ? `${b.subject} · ${b.grade}` : `${b.status}이라 지금은 살 수 없습니다`}</small>
                    <strong>{won(b.price)}</strong>
                  </div>
                  <button type="button" className="text-btn" onClick={() => void toggleCart(b.id)}>
                    빼기
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="panel">
          <h2>결제 방법</h2>
          <div className="choices">
            <label className={cardOn ? '' : 'off'}>
              <input type="radio" name="method" checked={method === 'card'} disabled={!cardOn} onChange={() => setChosen('card')} />
              <span>
                <strong>카드·간편결제</strong>
                <small>{cardOn ? '바로 결제하고 다음 등교일부터 받습니다' : '준비 중입니다'}</small>
              </span>
            </label>
            <label className={bankOn ? '' : 'off'}>
              <input type="radio" name="method" checked={method === 'transfer'} disabled={!bankOn} onChange={() => setChosen('transfer')} />
              <span>
                <strong>동아리 계좌입금</strong>
                <small>{bankOn ? '수령 3일 전까지 입금합니다' : '준비 중입니다'}</small>
              </span>
            </label>
          </div>
        </section>

        <section className="panel">
          <h2>받을 날짜</h2>
          <p className="hint">
            {settings.pickupPlace}, {settings.pickupTime}
          </p>
          <PickupCalendar key={method} method={method} closedDates={settings.closedDates} value={date} onChange={setPickedDate} />
        </section>

        <section className="panel">
          <h2>받는 사람</h2>
          <div className="form-row">
            <label>
              학번
              <input name="studentId" required inputMode="numeric" pattern="\d{3,10}" title="숫자만 입력해 주세요" defaultValue={profile.studentId} />
            </label>
            <label>
              {method === 'transfer' ? '입금자 이름' : '이름'}
              <input name="buyerName" required maxLength={20} defaultValue={profile.displayName} />
            </label>
          </div>
        </section>
      </div>

      <aside className="panel summary">
        <h2>결제 금액</h2>
        <dl>
          <div>
            <dt>책</dt>
            <dd>{selected.length}권</dd>
          </div>
          <div>
            <dt>수령</dt>
            <dd>{date ? koreanDate(date) : '가능한 날짜 없음'}</dd>
          </div>
          {method === 'transfer' && date && (
            <div>
              <dt>입금 마감</dt>
              <dd>{koreanDate(depositDeadline(date))}</dd>
            </div>
          )}
          <div className="total">
            <dt>합계</dt>
            <dd>{won(total)}</dd>
          </div>
        </dl>
        {blocked && (
          <p className="note bad">
            {blocked.reason}으로 {koreanDate(todayKst(blocked.blockedUntilMs))}까지 주문할 수 없습니다.
          </p>
        )}
        {tooMany && <p className="note warn">한 번에 {MAX_BOOKS_PER_ORDER}권까지 주문할 수 있습니다.</p>}
        <button
          className="btn btn-primary btn-wide"
          disabled={busy || !selected.length || !date || !!blocked || tooMany || (!cardOn && !bankOn)}
        >
          {busy ? '예약하는 중' : method === 'card' ? `${won(total)} 결제하기` : `${won(total)} 예약하기`}
        </button>
        <p className="hint">
          주문하면 <Link to="/guide/refund">취소·환불 규정</Link>에 동의한 것으로 봅니다.
        </p>
      </aside>
    </form>
  );
}
