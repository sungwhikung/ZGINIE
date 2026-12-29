import { Link } from 'react-router';
import { useStore } from '../../lib/store.tsx';

/** 문을 열기 전에 끝내야 하는 일. 다 끝나면 사라진다. */
export function SetupGuide() {
  const { books, settings, business } = useStore();
  if (!books) return null;
  const steps: [done: boolean, to: string, title: string, why: string][] = [
    [!!settings.accountNumber, '/admin/settings', '입금 계좌 넣기', '계좌가 없으면 주문을 받지 않습니다.'],
    [!!business.name && !!business.phone, '/admin/settings', '판매자 정보 넣기', '온라인으로 물건을 팔 때 법으로 공개해야 합니다.'],
    [settings.closedDates.length > 0, '/admin/settings', '쉬는 날 넣기', '방학과 공휴일을 넣지 않으면 그날도 수령일로 고를 수 있습니다.'],
    [books.length > 0, '/admin/books', '첫 책 올리기', '올리면 바로 책방에 보입니다.'],
  ];
  const left = steps.filter(([done]) => !done).length;
  if (!left) return null;
  return (
    <section className="panel setup">
      <h2>문 열기 전에 할 일 {left}가지</h2>
      <ul>
        {steps.map(([done, to, title, why]) => (
          <li key={title} className={done ? 'done' : ''}>
            {done ? (
              <strong>{title}</strong>
            ) : (
              <>
                <Link to={to}>{title}</Link>
                <small>{why}</small>
              </>
            )}
            {done && <small>끝냈습니다</small>}
          </li>
        ))}
      </ul>
    </section>
  );
}
