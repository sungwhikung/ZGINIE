import { collection, getDocs, query, where } from 'firebase/firestore';
import { useEffect, useMemo, useState } from 'react';
import { toCsv } from '../../../shared/csv.ts';
import { STATUS_LABEL, addDays, normalizeOrder, startOfDayKst, todayKst, won } from '../../../shared/policy.ts';
import type { Order } from '../../../shared/types.ts';
import { Empty } from '../../components/Layout.tsx';
import { errorMessage, getBackend } from '../../lib/firebase.ts';
import { useUi } from '../../lib/ui.tsx';

interface Entry {
  at: number;
  kind: '입금' | '환불';
  order: Order;
}

async function loadMonth(month: string): Promise<Entry[]> {
  const from = startOfDayKst(`${month}-01`);
  const to = startOfDayKst(`${addDays(`${month}-01`, 32).slice(0, 7)}-01`);
  const orders = collection(getBackend().db, 'orders');
  const range = (field: string) => getDocs(query(orders, where(field, '>=', from), where(field, '<', to)));
  const [paid, closed] = await Promise.all([range('paidAtMs'), range('closedAtMs')]);
  return [
    ...paid.docs.map((d) => normalizeOrder(d.id, d.data())).map((order): Entry => ({ at: order.paidAtMs!, kind: '입금', order })),
    ...closed.docs
      .map((d) => normalizeOrder(d.id, d.data()))
      .filter((o) => o.status === 'refunded')
      .map((order): Entry => ({ at: order.closedAtMs!, kind: '환불', order })),
  ].sort((a, b) => a.at - b.at);
}

export function AdminSales() {
  const { toast } = useUi();
  const [month, setMonth] = useState(todayKst(Date.now()).slice(0, 7));
  const [entries, setEntries] = useState<Entry[] | null>(null);

  useEffect(() => {
    if (!/^\d{4}-\d{2}$/.test(month)) return;
    let cancelled = false;
    setEntries(null);
    loadMonth(month).then(
      (rows) => !cancelled && setEntries(rows),
      (err: unknown) => {
        if (cancelled) return;
        setEntries([]);
        toast(errorMessage(err), 'error');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [month, toast]);

  const sum = useMemo(() => {
    const total = (kind: Entry['kind']) => (entries ?? []).filter((e) => e.kind === kind).reduce((n, e) => n + e.order.total, 0);
    return { paid: total('입금'), refunded: total('환불') };
  }, [entries]);

  function download() {
    const csv = toCsv([
      ['날짜', '구분', '금액', '주문번호', '학번', '이름', '책', '권수', '수령일', '지금 상태'],
      ...entries!.map(({ at, kind, order: o }) => [
        todayKst(at),
        kind,
        kind === '환불' ? -o.total : o.total,
        o.id,
        o.studentId,
        o.buyerName,
        o.items.map((i) => i.title).join(' / '),
        o.items.length,
        o.pickupDate,
        STATUS_LABEL[o.status] ?? o.status,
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
      {!entries ? (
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
              <dt>남은 금액</dt>
              <dd>{won(sum.paid - sum.refunded)}</dd>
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
                  {entries.map(({ at, kind, order: o }) => (
                    <tr key={`${o.id}-${kind}`}>
                      <td>{todayKst(at).slice(5).replace('-', '.')}</td>
                      <td>{kind}</td>
                      <td>
                        {o.studentId} {o.buyerName}
                      </td>
                      <td>{o.items.map((i) => i.title).join(', ')}</td>
                      <td className="num">{won(kind === '환불' ? -o.total : o.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="이 달에는 입금이나 환불이 없습니다" />
          )}
          <p className="hint">관리자가 입금 확인과 환불 완료를 누른 날을 기준으로 합니다. 책을 사들이며 준 돈은 들어 있지 않습니다.</p>
        </>
      )}
    </>
  );
}
