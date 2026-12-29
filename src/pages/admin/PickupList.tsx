import { useState } from 'react';
import { Link } from 'react-router';
import { koreanDate, todayKst, won } from '../../../shared/policy.ts';
import { Empty, Waiting } from '../../components/Layout.tsx';
import { errorMessage, post } from '../../lib/firebase.ts';
import { useStore } from '../../lib/store.tsx';
import { useUi } from '../../lib/ui.tsx';

/** 책을 나눠 줄 때 들고 볼 수 있는 하루치 명단 */
export function PickupList() {
  const { orders, settings } = useStore();
  const { toast } = useUi();
  const [date, setDate] = useState(todayKst(Date.now()));
  const [busy, setBusy] = useState('');

  /** 줄 선 학생을 빨리 보내야 하니 다시 묻지 않는다. 잘못 누르면 바로 되돌릴 수 있다. */
  async function mark(id: string, action: 'picked_up' | 'undo_pickup', done: string) {
    setBusy(id);
    try {
      await post(`orders/${id}/admin`, { action });
      toast(done);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy('');
    }
  }

  if (!orders) return <Waiting />;
  const list = orders
    .filter((o) => o.pickupDate === date && (o.status === 'paid' || o.status === 'picked_up'))
    .sort((a, b) => a.studentId.localeCompare(b.studentId, 'ko', { numeric: true }));

  return (
    <section className="pickup-list">
      <div className="filters no-print">
        <label className="month">
          <span className="sr">수령일</span>
          <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </label>
        <div className="order-actions">
          <Link className="btn btn-line" to="/admin/orders">
            주문으로
          </Link>
          <button className="btn btn-primary" disabled={!list.length} onClick={() => window.print()}>
            인쇄하기
          </button>
        </div>
      </div>
      <h2>
        {koreanDate(date)} 수령 명단 {list.length}건
        {list.length > 0 && <span className="no-print">, 남은 {list.filter((o) => o.status === 'paid').length}건</span>}
      </h2>
      <p className="hint">
        {settings.pickupPlace}, {settings.pickupTime}
      </p>
      {list.length ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>받음</th>
                <th>학번</th>
                <th>이름</th>
                <th>책</th>
                <th className="num">금액</th>
              </tr>
            </thead>
            <tbody>
              {list.map((o) => (
                <tr key={o.id}>
                  <td>
                    <span className="tick only-print">{o.status === 'picked_up' ? '✓' : ''}</span>
                    {o.status === 'paid' ? (
                      <button
                        className="btn btn-primary btn-small no-print"
                        disabled={!!busy}
                        onClick={() => void mark(o.id, 'picked_up', `${o.studentId} ${o.buyerName} 학생에게 건넸습니다.`)}
                      >
                        건넸어요
                      </button>
                    ) : (
                      <button
                        className="text-btn no-print"
                        disabled={!!busy}
                        onClick={() => void mark(o.id, 'undo_pickup', '되돌렸습니다.')}
                      >
                        ✓ 되돌리기
                      </button>
                    )}
                  </td>
                  <td>{o.studentId}</td>
                  <td>{o.buyerName}</td>
                  <td>
                    {o.items.map((i) => (
                      <div key={i.bookId}>{i.title}</div>
                    ))}
                  </td>
                  <td className="num">{won(o.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title="이날 받아 갈 책이 없습니다" />
      )}
    </section>
  );
}
