import { useState } from 'react';
import { Link } from 'react-router';
import { koreanDate, todayKst, won } from '../../../shared/policy.ts';
import { Empty } from '../../components/Layout.tsx';
import { useStore } from '../../lib/store.tsx';

/** 책을 나눠 줄 때 들고 볼 수 있는 하루치 명단 */
export function PickupList() {
  const { orders, settings } = useStore();
  const [date, setDate] = useState(todayKst(Date.now()));
  if (!orders) return <p className="loading">불러오는 중</p>;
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
                    <span className="tick">{o.status === 'picked_up' ? '✓' : ''}</span>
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
