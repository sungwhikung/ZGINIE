import { useEffect, useState, type FormEvent } from 'react';
import { Link, NavLink, useParams } from 'react-router';
import { PAID_LEAD_DAYS, STATUS_LABEL, calendarUrl, canSelfRefund, depositDeadline, koreanDate, matchesBook, todayKst, won } from '../../shared/policy.ts';
import type { Order } from '../../shared/types.ts';
import { BankBox } from '../components/BankBox.tsx';
import { BookCard, Cover } from '../components/Book.tsx';
import { PickupCalendar } from '../components/PickupCalendar.tsx';
import { Empty, LoginGate, PageHead, Waiting } from '../components/Layout.tsx';
import { errorMessage, post } from '../lib/firebase.ts';
import { markRepliesSeen } from '../lib/seen.ts';
import { useStore } from '../lib/store.tsx';
import { Modal, useUi } from '../lib/ui.tsx';

export function MyPage() {
  const { tab = 'orders' } = useParams();
  return (
    <div className="wrap page my">
      <LoginGate reason="로그인하면 주문 내역을 볼 수 있습니다">
        <PageHead title="내 정보" />
        <nav className="tabs" aria-label="내 정보">
          <NavLink to="/my" end>
            주문 내역
          </NavLink>
          <NavLink to="/my/inquiries">1:1 문의</NavLink>
          <NavLink to="/my/wishes">찾는 책</NavLink>
          <NavLink to="/my/profile">회원 정보</NavLink>
        </nav>
        {tab === 'inquiries' ? <Inquiries /> : tab === 'wishes' ? <Wishes /> : tab === 'profile' ? <Profile /> : <Orders />}
      </LoginGate>
    </div>
  );
}

function Orders() {
  const { orders, user, restriction } = useStore();
  const email = user?.email?.toLowerCase();
  const mine = orders?.filter((o) => o.buyerEmail === email);
  if (!mine) return <Waiting />;
  return (
    <>
      {restriction && restriction.blockedUntilMs > Date.now() && (
        <p className="note bad">
          {restriction.reason}으로 {koreanDate(todayKst(restriction.blockedUntilMs))}까지 주문할 수 없습니다.
        </p>
      )}
      {mine.length ? (
        <div className="orders">
          {mine.map((o) => (
            <OrderCard key={o.id} order={o} />
          ))}
        </div>
      ) : (
        <Empty title="주문한 책이 없습니다">
          <Link className="btn btn-primary" to="/books">
            책 고르러 가기
          </Link>
        </Empty>
      )}
    </>
  );
}

function orderMessage(o: Order): string {
  switch (o.status) {
    case 'awaiting_deposit':
      return o.depositNotifiedAtMs
        ? '동아리가 입금을 확인하고 있습니다.'
        : `${koreanDate(depositDeadline(o.pickupDate))}까지 ${won(o.total)}을 ‘${o.buyerName}’ 이름으로 입금해 주세요.`;
    case 'paid':
      return o.noShow ? '정한 날에 책을 받지 않았습니다. 1:1 문의로 새 날짜를 정해 주세요.' : '정한 날에 학번과 이름을 말하고 받아 가세요.';
    case 'refund_requested':
      return '동아리가 환불을 준비하고 있습니다.';
    default:
      return o.closeReason ?? '';
  }
}

function OrderCard({ order: o }: { order: Order }) {
  const { books, settings } = useStore();
  const { toast, confirm } = useUi();
  const [busy, setBusy] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const [dateOpen, setDateOpen] = useState(false);
  const [newDate, setNewDate] = useState(o.pickupDate);

  async function run(path: string, body: Record<string, unknown>, done: string) {
    setBusy(true);
    try {
      await post(`orders/${o.id}/${path}`, body);
      toast(done);
      setRefundOpen(false);
      setDateOpen(false);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  const sentMoney = o.status === 'paid' || (o.status === 'awaiting_deposit' && !!o.depositNotifiedAtMs);
  const canCancel =
    (o.status === 'awaiting_deposit' && !sentMoney) ||
    (sentMoney && canSelfRefund(o.pickupDate, Date.now()));

  async function cancel() {
    if (sentMoney) return setRefundOpen(true);
    const ok = await confirm({
      title: '주문을 취소할까요?',
      body: '예약한 책은 다른 학생이 살 수 있게 됩니다.',
      action: '주문 취소',
      danger: true,
    });
    if (ok) await run('cancel', {}, '주문을 취소했습니다.');
  }

  const closed = ['cancelled', 'refunded', 'picked_up'].includes(o.status);
  return (
    <article className={`order ${closed ? 'closed' : ''}`}>
      <header>
        <span className={`status s-${o.status}`}>{STATUS_LABEL[o.status] ?? o.status}</span>
        <small>{o.id}</small>
      </header>
      <ul>
        {o.items.map((i) => {
          const book = books?.find((b) => b.id === i.bookId);
          return (
            <li key={i.bookId}>
              <span className="mini-cover">
                <Cover book={book ?? { title: i.title, author: '', subject: '' }} />
              </span>
              <span>{i.title}</span>
              <span>{won(i.price)}</span>
            </li>
          );
        })}
      </ul>
      <dl>
        <div>
          <dt>받는 날</dt>
          <dd>
            {koreanDate(o.pickupDate)} {o.pickupPlace}
          </dd>
        </div>
        <div>
          <dt>계좌입금</dt>
          <dd>
            <strong>{won(o.total)}</strong>
          </dd>
        </div>
      </dl>
      <p className="order-msg">{orderMessage(o)}</p>
      {o.status === 'awaiting_deposit' && !o.depositNotifiedAtMs && <BankBox />}
      <div className="order-actions">
        {canCancel && (
          <button className="btn btn-line btn-small" disabled={busy} onClick={() => void cancel()}>
            {sentMoney ? '취소하고 환불받기' : '주문 취소'}
          </button>
        )}
        {o.status === 'paid' && canSelfRefund(o.pickupDate, Date.now()) && (
          <button className="btn btn-line btn-small" disabled={busy} onClick={() => (setNewDate(o.pickupDate), setDateOpen(true))}>
            받는 날 바꾸기
          </button>
        )}
        {(o.status === 'paid' || o.status === 'awaiting_deposit') && o.pickupDate >= todayKst(Date.now()) && (
          <a className="btn btn-line btn-small" href={calendarUrl(o)} target="_blank" rel="noreferrer">
            캘린더에 넣기
          </a>
        )}
        {o.status === 'awaiting_deposit' && !o.depositNotifiedAtMs && (
          <button className="btn btn-primary btn-small" disabled={busy} onClick={() => void run('deposit', {}, '동아리에 알렸습니다.')}>
            입금했어요
          </button>
        )}
      </div>

      <Modal open={dateOpen} onClose={() => setDateOpen(false)} title="받는 날 바꾸기" narrow>
        <PickupCalendar closedDates={settings.closedDates} value={newDate} onChange={setNewDate} leadDays={PAID_LEAD_DAYS} />
        <button
          className="btn btn-primary btn-wide"
          disabled={busy || newDate === o.pickupDate}
          onClick={() => void run('reschedule', { pickupDate: newDate }, `${koreanDate(newDate)}로 바꿨습니다.`)}
        >
          {newDate === o.pickupDate ? '새 날짜를 골라 주세요' : `${koreanDate(newDate)}로 바꾸기`}
        </button>
      </Modal>
      <Modal open={refundOpen} onClose={() => setRefundOpen(false)} title="환불받을 계좌" narrow>
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            const refundAccount = String(new FormData(e.currentTarget).get('account'));
            void run('cancel', { refundAccount }, '환불을 요청했습니다.');
          }}
        >
          <p className="modal-text">동아리가 입금을 확인한 뒤 {won(o.total)}을 보내 드립니다. 계좌 정보는 환불이 끝나면 지웁니다.</p>
          <label>
            은행, 계좌번호, 예금주
            <input name="account" required maxLength={80} placeholder="농협 000-0000-0000-00 홍길동" />
          </label>
          <button className="btn btn-danger btn-wide" disabled={busy}>
            취소하고 환불 요청하기
          </button>
        </form>
      </Modal>
    </article>
  );
}

function Inquiries() {
  const { inquiries, user } = useStore();
  const { toast } = useUi();
  const [busy, setBusy] = useState(false);
  const email = user?.email?.toLowerCase() ?? '';
  const mine = inquiries?.filter((i) => i.userEmail === email) ?? [];
  useEffect(() => markRepliesSeen(inquiries, email), [inquiries, email]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    setBusy(true);
    try {
      await post('inquiries', { category: f.get('category'), title: f.get('title'), content: f.get('content') });
      form.reset();
      toast('문의를 보냈습니다.');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="two-col">
      <form className="panel form" onSubmit={submit}>
        <h2>문의하기</h2>
        <label>
          종류
          <select name="category">
            {['도서 상태 문의', '입금/환불 문의', '수령 문의', '기타 문의'].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          제목
          <input name="title" required maxLength={80} />
        </label>
        <label>
          내용
          <textarea name="content" required maxLength={2000} rows={6} placeholder="주문에 대한 문의라면 주문번호를 함께 적어 주세요." />
        </label>
        <button className="btn btn-primary" disabled={busy}>
          보내기
        </button>
      </form>
      <div className="inquiries">
        {!inquiries ? <Waiting /> : mine.length === 0 && <Empty title="보낸 문의가 없습니다" />}
        {mine.map((i) => (
          <article key={i.id} className="inquiry">
            <small>
              {i.category} · {i.createdAt} · {i.status}
            </small>
            <h3>{i.title}</h3>
            <p>{i.content}</p>
            {i.reply && (
              <div className="reply">
                <strong>GINIE 답변</strong>
                <p>{i.reply}</p>
              </div>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}

function Wishes() {
  const { wishes, saveWish, books } = useStore();
  const { toast } = useUi();
  const [busy, setBusy] = useState(false);
  const found = (books ?? []).filter((b) => b.status === '판매중' && wishes.some((w) => matchesBook(b, w.q)));

  async function change(q: string, remove: boolean): Promise<boolean> {
    setBusy(true);
    try {
      await saveWish(q, remove);
      return true;
    } catch (err) {
      toast(errorMessage(err), 'error');
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="wishes">
      <form
        className="wish-form"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          void change(String(new FormData(form).get('q')).trim(), false).then((ok) => ok && form.reset());
        }}
      >
        <input name="q" required maxLength={60} placeholder="수학의 정석" aria-label="찾는 책 제목이나 저자" />
        <button className="btn btn-primary" disabled={busy}>
          적어 두기
        </button>
      </form>
      <p className="hint">제목이나 저자를 적어 두면, 맞는 책이 판매 중일 때 여기와 홈에 표시됩니다.</p>
      {wishes.length > 0 && (
        <ul className="wanted">
          {wishes.map((w) => (
            <li key={w.q}>
              {w.q}
              <button className="text-btn" disabled={busy} onClick={() => void change(w.q, true)} aria-label={`${w.q} 지우기`}>
                지우기
              </button>
            </li>
          ))}
        </ul>
      )}
      {found.length > 0 ? (
        <section className="section">
          <h2>지금 살 수 있습니다</h2>
          <div className="book-grid">
            {found.map((b) => (
              <BookCard key={b.id} book={b} />
            ))}
          </div>
        </section>
      ) : (
        wishes.length > 0 && <Empty title="아직 들어온 책이 없습니다" />
      )}
    </div>
  );
}

function Profile() {
  const { profile, saveProfile, signOut } = useStore();
  const { toast, confirm } = useUi();
  const [busy, setBusy] = useState(false);
  if (!profile) return null;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => String(f.get(k)).trim();
    setBusy(true);
    try {
      await saveProfile({ displayName: get('name'), gradeClass: get('grade'), studentId: get('studentId') });
      toast('저장했습니다.');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function leave() {
    const ok = await confirm({
      title: '탈퇴할까요?',
      body: '회원 정보와 장바구니가 바로 삭제됩니다. 주문 기록은 법에 정해진 기간 동안 보관합니다.',
      action: '탈퇴하기',
      danger: true,
    });
    if (!ok) return;
    try {
      await post('me/delete');
      await signOut();
      toast('탈퇴했습니다.');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  return (
    <div className="profile">
      <form className="panel form" onSubmit={submit}>
        <label>
          이메일
          <input value={profile.email} disabled />
        </label>
        <label>
          학년·반
          <input name="grade" required maxLength={20} defaultValue={profile.gradeClass} />
        </label>
        <label>
          학번
          <input name="studentId" required inputMode="numeric" pattern="\d{3,10}" title="숫자만 입력해 주세요" defaultValue={profile.studentId} />
        </label>
        <label>
          이름
          <input name="name" required maxLength={20} defaultValue={profile.displayName} />
        </label>
        <button className="btn btn-primary" disabled={busy}>
          저장
        </button>
      </form>
      <p className="hint">약관에 동의한 날: {profile.agreedAt}</p>
      <div className="profile-out">
        <button className="btn btn-line" onClick={() => void signOut()}>
          로그아웃
        </button>
        <button className="text-btn" onClick={() => void leave()}>
          회원 탈퇴
        </button>
      </div>
    </div>
  );
}
