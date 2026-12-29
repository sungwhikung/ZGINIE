import { collection, getDocs, query, where } from 'firebase/firestore';
import { useEffect, useMemo, useState } from 'react';
import { toCsv } from '../../../shared/csv.ts';
import { OFFER_LABEL, STATUS_LABEL, addDays, normalizeOrder, startOfDayKst, todayKst, won } from '../../../shared/policy.ts';
import type { Offer, Order } from '../../../shared/types.ts';
import { Empty } from '../../components/Layout.tsx';
import { errorMessage, getBackend, post } from '../../lib/firebase.ts';

interface Entry {
  at: number;
  kind: '입금' | '환불' | '매입';
  /** 들어온 돈은 양수, 나간 돈은 음수 */
  amount: number;
  id: string;
  studentId: string;
  name: string;
  books: string[];
  pickupDate: string;
  status: string;
}

const ofOrder = (o: Order, kind: '입금' | '환불'): Entry => ({
  at: (kind === '입금' ? o.paidAtMs : o.closedAtMs)!,
  kind,
  amount: kind === '입금' ? o.total : -o.total,
  id: o.id,
  studentId: o.studentId,
  name: o.buyerName,
  books: o.items.map((i) => i.title),
  pickupDate: o.pickupDate,
  status: STATUS_LABEL[o.status] ?? o.status,
});

const ofOffer = (o: Offer): Entry => ({
  at: o.receivedAtMs!,
  kind: '매입',
  amount: -o.agreedPrice!,
  id: o.id,
  studentId: o.studentId,
  name: o.userName,
  books: [o.title],
  pickupDate: '',
  status: OFFER_LABEL[o.status],
});

async function loadMonth(month: string): Promise<Entry[]> {
  const from = startOfDayKst(`${month}-01`);
  const to = startOfDayKst(`${addDays(`${month}-01`, 32).slice(0, 7)}-01`);
  const orders = collection(getBackend().db, 'orders');
  const range = (field: string) => getDocs(query(orders, where(field, '>=', from), where(field, '<', to)));
  const [paid, closed, bought] = await Promise.all([
    range('paidAtMs'),
    range('closedAtMs'),
    post<{ offers: Offer[] }>('offers/bought', { month }),
  ]);
  return [
    ...paid.docs.map((d) => ofOrder(normalizeOrder(d.id, d.data()), '입금')),
    ...closed.docs
      .map((d) => normalizeOrder(d.id, d.data()))
      .filter((o) => o.status === 'refunded')
      .map((o) => ofOrder(o, '환불')),
    ...bought.offers.map(ofOffer),
  ].sort((a, b) => a.at - b.at);
}

export function AdminSales() {
  const [error, setError] = useState('');
  const [month, setMonth] = useState(todayKst(Date.now()).slice(0, 7));
  const [entries, setEntries] = useState<Entry[] | null>(null);

  useEffect(() => {
    if (!/^\d{4}-\d{2}$/.test(month)) return;
    let cancelled = false;
    setEntries(null);
    setError('');
    loadMonth(month).then(
      (rows) => !cancelled && setEntries(rows),
      (err: unknown) => !cancelled && setError(errorMessage(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [month]);

  const sum = useMemo(() => {
    const total = (kind: Entry['kind']) => (entries ?? []).filter((e) => e.kind === kind).reduce((n, e) => n + e.amount, 0);
    return { paid: total('입금'), refunded: total('환불'), bought: total('매입') };
  }, [entries]);

  function download() {
    const csv = toCsv([
      ['날짜', '구분', '금액', '번호', '학번', '이름', '책', '권수', '수령일', '지금 상태'],
      ...entries!.map((e) => [
        todayKst(e.at),
        e.kind,
        e.amount,
        e.id,
        e.studentId,
        e.name,
        e.books.join(' / '),
        e.books.length,
        e.pickupDate,
        e.status,
      ]),
    ]);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `GINIE-${month}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  return (
    <>
      <div className="filters">
        <label className="month">
          <span className="sr">정산할 달</span>
          <input type="month" value={month} max={todayKst(Date.now()).slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        </label>
        <button className="btn btn-primary" disabled={!entries?.length} onClick={download}>
          엑셀 파일로 받기
        </button>
      </div>
      {error ? (
        <Empty title="정산 내역을 불러오지 못했습니다">
          <p>{error}</p>
        </Empty>
      ) : !entries ? (
        <p className="loading">불러오는 중</p>
      ) : (
        <>
          <dl className="totals">
            <div>
              <dt>입금 확인</dt>
              <dd>{won(sum.paid)}</dd>
            </div>
            <div>
              <dt>환불</dt>
              <dd>{won(sum.refunded)}</dd>
            </div>
            <div>
              <dt>책 사들인 돈</dt>
              <dd>{won(sum.bought)}</dd>
            </div>
            <div>
              <dt>남은 금액</dt>
              <dd>{won(sum.paid + sum.refunded + sum.bought)}</dd>
            </div>
          </dl>
          {entries.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>날짜</th>
                    <th>구분</th>
                    <th>학번 이름</th>
                    <th>책</th>
                    <th className="num">금액</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((e) => (
                    <tr key={`${e.id}-${e.kind}`}>
                      <td>{todayKst(e.at).slice(5).replace('-', '.')}</td>
                      <td>{e.kind}</td>
                      <td>
                        {e.studentId} {e.name}
                      </td>
                      <td>{e.books.join(', ')}</td>
                      <td className="num">{won(e.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="이 달에는 들어오거나 나간 돈이 없습니다" />
          )}
          <p className="hint">관리자가 입금 확인, 환불 완료, 책 받음을 누른 날을 기준으로 합니다.</p>
        </>
      )}
    </>
  );
}
