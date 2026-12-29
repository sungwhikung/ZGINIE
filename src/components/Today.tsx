import { Link } from 'react-router';
import { depositDeadline, nearDate, todayKst, won } from '../../shared/policy.ts';
import type { Order } from '../../shared/types.ts';
import { unseenReplies } from '../lib/seen.ts';
import { useStore } from '../lib/store.tsx';

function orderLine(o: Order, now: number): string {
  if (o.status === 'awaiting_deposit') {
    if (o.depositNotifiedAtMs) return '';
    const due = depositDeadline(o.pickupDate);
    return due < todayKst(now) ? '' : `${nearDate(due, now)}까지 ${won(o.total)}을 입금해 주세요.`;
  }
  if (o.status !== 'paid') return '';
  if (o.noShow || o.pickupDate < todayKst(now)) return '받지 않은 책이 있습니다. 1:1 문의로 새 날짜를 정해 주세요.';
  return `${nearDate(o.pickupDate, now)} ${o.pickupPlace}에서 책을 받으세요.`;
}

/** 따로 알림을 보낼 수 없으니, 학생이 지금 해야 할 일을 홈 맨 위에 보여 준다. */
export function Today() {
  const { user, orders, inquiries, acceptedOffers } = useStore();
  const email = user?.email?.toLowerCase();
  if (!email) return null;
  const now = Date.now();
  const rows: [key: string, to: string, text: string][] = [];
  const mine = (orders ?? []).filter((o) => o.buyerEmail === email).sort((a, b) => a.pickupDate.localeCompare(b.pickupDate));
  for (const o of mine) {
    const line = orderLine(o, now);
    if (line) rows.push([o.id, '/my', line]);
  }
  if (acceptedOffers) rows.push(['offers', '/sell', `동아리가 신청한 책 ${acceptedOffers}권을 받기로 했습니다. 책을 가져와 주세요.`]);
  if (unseenReplies(inquiries, email).length) rows.push(['reply', '/my/inquiries', '1:1 문의에 답변이 왔습니다.']);
  if (!rows.length) return null;
  return (
    <section className="wrap today" aria-label="지금 할 일">
      {rows.slice(0, 4).map(([key, to, line]) => (
        <Link key={key} to={to}>
          <span>{line}</span>
          <b>보기</b>
        </Link>
      ))}
    </section>
  );
}

export function ClosedNote() {
  const { open } = useStore();
  if (open) return null;
  return <p className="note warn">지금은 주문을 받지 않습니다. 마음에 드는 책은 장바구니에 담아 두세요.</p>;
}
