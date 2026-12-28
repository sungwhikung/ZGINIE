import { collection, onSnapshot } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { STATUS_LABEL, depositDeadline, koreanDate, todayKst, won } from '../../../shared/policy.ts';
import type { Order, Restriction } from '../../../shared/types.ts';
import { Empty } from '../../components/Layout.tsx';
import { errorMessage, getBackend, post } from '../../lib/firebase.ts';
import { useStore } from '../../lib/store.tsx';
import { Modal, useUi } from '../../lib/ui.tsx';

/** 관리자가 지금 처리해야 하는 주문 */
export function needsAction(o: Order): boolean {
  return (
    o.status === 'refund_requested' ||
    (o.status === 'awaiting_deposit' && (!!o.depositNotifiedAtMs || o.expiresAtMs <= Date.now())) ||
    (o.status === 'paid' && !o.noShow && o.pickupDate < todayKst(Date.now()))
  );
}

const FILTERS: [key: string, label: string, test: (o: Order, today: string) => boolean][] = [
  ['todo', '처리할 주문', (o) => needsAction(o)],
  ['today', '오늘 수령', (o, today) => o.status === 'paid' && o.pickupDate === today],
  ['paid', '수령 대기', (o) => o.status === 'paid'],
  ['deposit', '입금 대기', (o) => o.status === 'awaiting_deposit'],
  ['all', '전체', () => true],
];

export function AdminOrders() {
  const { orders } = useStore();
  const [filter, setFilter] = useState('todo');
  const [q, setQ] = useState('');
  if (!orders) return <p className="loading">불러오는 중</p>;

  const today = todayKst(Date.now());
  const needle = q.trim().toLowerCase();
  const test = FILTERS.find(([key]) => key === filter)![2];
  const list = orders.filter((o) =>
    needle
      ? `${o.id} ${o.buyerName} ${o.studentId} ${o.buyerEmail} ${o.items.map((i) => i.title).join(' ')}`.toLowerCase().includes(needle)
      : test(o, today),
  );

  return (
    <>
      <div className="filters">
        <div className="chips" role="group" aria-label="주문 상태">
          {FILTERS.map(([key, label, t]) => (
            <button key={key} aria-pressed={!needle && filter === key} onClick={() => (setFilter(key), setQ(''))}>
              {label} {orders.filter((o) => t(o, today)).length}
            </button>
          ))}
        </div>
        <label className="search">
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="이름, 학번, 주문번호, 책" aria-label="주문 검색" />
        </label>
      </div>
      {list.length ? (
        <div className="admin-list">
          {list.map((o) => (
            <AdminOrder key={o.id} order={o} />
          ))}
        </div>
      ) : (
        <Empty title={needle ? '검색한 주문이 없습니다' : filter === 'todo' ? '처리할 주문이 없습니다' : '해당하는 주문이 없습니다'} />
      )}
      <Restrictions />
    </>
  );
}

interface Action {
  action: string;
  label: string;
  title: string;
  body: string;
  danger?: boolean;
  primary?: boolean;
}

function actionsFor(o: Order): Action[] {
  const refundBody =
    o.method === 'card'
      ? `토스페이먼츠에서 ${won(o.total)} 전액이 바로 환불됩니다. 되돌릴 수 없습니다.`
      : `${won(o.total)}을 학생에게 이미 보냈을 때만 누르세요. 이 버튼은 돈을 보내지 않습니다.`;
  const refund: Action = {
    action: 'refund',
    label: o.method === 'card' ? '환불' : '환불 완료',
    title: o.method === 'card' ? '결제를 환불할까요?' : '환불을 끝냈나요?',
    body: refundBody,
    danger: true,
  };
  switch (o.status) {
    case 'awaiting_deposit':
      return [
        { action: 'cancel', label: '취소', title: '주문을 취소할까요?', body: '이용 제한 없이 예약만 풉니다.', danger: true },
        {
          action: 'cancel_unpaid',
          label: '미입금 취소',
          title: '미입금으로 취소할까요?',
          body: '예약을 풀고 이 학생의 주문을 제한합니다. 첫 번째는 14일, 두 번째부터는 학기 말까지입니다.',
          danger: true,
        },
        {
          action: 'confirm_deposit',
          label: '입금 확인',
          title: '입금을 확인했나요?',
          body: `통장에서 ${o.buyerName} 이름으로 ${won(o.total)}이 들어왔는지 확인해 주세요.`,
          primary: true,
        },
      ];
    case 'paid':
      return [
        refund,
        ...(o.noShow || o.pickupDate >= todayKst(Date.now())
          ? []
          : [
              {
                action: 'no_show',
                label: '미수령 기록',
                title: '미수령으로 기록할까요?',
                body: '이 학생의 주문을 제한합니다. 결제는 그대로 남으니 날짜를 다시 잡거나 환불해 주세요.',
                danger: true,
              },
            ]),
        {
          action: 'picked_up',
          label: '수령 완료',
          title: '책을 건넸나요?',
          body: `${o.studentId} ${o.buyerName} 학생이 맞는지 확인해 주세요.`,
          primary: true,
        },
      ];
    case 'refund_requested':
      return [refund];
    case 'picked_up':
      return [refund];
    default:
      return [];
  }
}

function AdminOrder({ order: o }: { order: Order }) {
  const { toast, confirm } = useUi();
  const [busy, setBusy] = useState(false);
  const [dateOpen, setDateOpen] = useState(false);

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    try {
      await post(`orders/${o.id}/admin`, body);
      toast('처리했습니다.');
      setDateOpen(false);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function act(a: Action) {
    if (await confirm({ title: a.title, body: a.body, action: a.label, danger: a.danger })) await send({ action: a.action });
  }

  return (
    <article className="admin-order">
      <div>
        <p>
          <span className={`status s-${o.status}`}>{STATUS_LABEL[o.status] ?? o.status}</span>
          {o.noShow && <span className="status s-cancelled">미수령</span>}
          <small>{o.id}</small>
        </p>
        <h3>
          {o.studentId} {o.buyerName}
        </h3>
        <p>{o.items.map((i) => i.title).join(', ')}</p>
        <small>
          {o.payLabel ?? (o.method === 'card' ? '온라인 결제' : '계좌입금')} · 수령 {koreanDate(o.pickupDate)} · {o.buyerEmail}
        </small>
        {o.status === 'awaiting_deposit' && (
          <p className="hint">
            {o.depositNotifiedAtMs ? '학생이 입금했다고 알렸습니다. ' : ''}
            마감 {koreanDate(depositDeadline(o.pickupDate))}
          </p>
        )}
        {o.refundAccount && (
          <p className="note warn">
            환불 계좌: <strong>{o.refundAccount}</strong>
          </p>
        )}
        {o.closeReason && ['cancelled', 'refunded'].includes(o.status) && <p className="hint">{o.closeReason}</p>}
      </div>
      <div className="admin-order-side">
        <strong>{won(o.total)}</strong>
        <div className="order-actions">
          {o.receiptUrl && (
            <a className="btn btn-line btn-small" href={o.receiptUrl} target="_blank" rel="noreferrer">
              영수증
            </a>
          )}
          {o.status === 'paid' && (
            <button className="btn btn-line btn-small" disabled={busy} onClick={() => setDateOpen(true)}>
              날짜 변경
            </button>
          )}
          {actionsFor(o).map((a) => (
            <button
              key={a.action}
              className={`btn btn-small ${a.primary ? 'btn-primary' : 'btn-line'}`}
              disabled={busy}
              onClick={() => void act(a)}
            >
              {a.label}
            </button>
          ))}
        </div>
      </div>
      <Modal open={dateOpen} onClose={() => setDateOpen(false)} title="수령일 변경" narrow>
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            void send({ action: 'reschedule', pickupDate: String(new FormData(e.currentTarget).get('date')) });
          }}
        >
          <label>
            새 수령일
            <input type="date" name="date" required min={todayKst(Date.now())} defaultValue={o.pickupDate} />
          </label>
          <button className="btn btn-primary btn-wide" disabled={busy}>
            변경하기
          </button>
        </form>
      </Modal>
    </article>
  );
}

function Restrictions() {
  const { toast, confirm } = useUi();
  const [list, setList] = useState<Restriction[]>([]);
  useEffect(
    () =>
      onSnapshot(
        collection(getBackend().db, 'restrictions'),
        (s) => setList(s.docs.map((d) => ({ ...(d.data() as Restriction), email: d.id }))),
        (err) => console.error('이용 제한 구독 실패', err),
      ),
    [],
  );
  if (!list.length) return null;

  async function clear(r: Restriction) {
    if (!(await confirm({ title: '이용 제한을 풀까요?', body: `${r.email}의 기록을 지우고 바로 주문할 수 있게 합니다.`, action: '제한 풀기' })))
      return;
    try {
      await post(`restrictions/${encodeURIComponent(r.email)}/clear`);
      toast('제한을 풀었습니다.');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  return (
    <section className="section">
      <h2>이용 제한</h2>
      <div className="admin-list">
        {list.map((r) => (
          <div key={r.email} className="admin-row">
            <div>
              <strong>{r.email}</strong>
              <small>
                {r.reason} {r.strikes}회 ·{' '}
                {r.blockedUntilMs > Date.now() ? `${koreanDate(todayKst(r.blockedUntilMs))}까지` : '제한 기간 끝남'}
              </small>
            </div>
            <button className="btn btn-line btn-small" onClick={() => void clear(r)}>
              제한 풀기
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
