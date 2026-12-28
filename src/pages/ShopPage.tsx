import { useSearchParams } from 'react-router';
import { GRADES, SUBJECTS, matchesBook } from '../../shared/policy.ts';
import type { Book } from '../../shared/types.ts';
import { BookCard, BookGridSkeleton } from '../components/Book.tsx';
import { Icon } from '../components/Icon.tsx';
import { Empty, PageHead } from '../components/Layout.tsx';
import { WishButton } from '../components/Wish.tsx';
import { useStore } from '../lib/store.tsx';

const SORTS: Record<string, [label: string, compare: (a: Book, b: Book) => number]> = {
  new: ['최신순', (a, b) => b.createdAt - a.createdAt],
  low: ['낮은 가격순', (a, b) => a.price - b.price],
  high: ['높은 가격순', (a, b) => b.price - a.price],
};

export function ShopPage() {
  const { books } = useStore();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const subject = params.get('subject') ?? '';
  const grade = params.get('grade') ?? '';
  const sort = params.get('sort') ?? 'new';
  const all = params.get('all') === '1';

  const set = (key: string, value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );

  const needle = q.trim();
  const list = (books ?? [])
    .filter((b) => all || b.status === '판매중')
    .filter((b) => !subject || b.subject === subject)
    .filter((b) => !grade || b.grade === grade)
    .filter((b) => !needle || matchesBook(b, needle))
    .sort((SORTS[sort] ?? SORTS.new!)[1]);

  return (
    <div className="wrap page">
      <PageHead title="책방">
        <label className="search">
          <Icon name="search" />
          <input type="search" value={q} onChange={(e) => set('q', e.target.value)} placeholder="책 제목, 저자, 과목" aria-label="책 검색" />
        </label>
      </PageHead>

      <div className="filters">
        <div className="chips" role="group" aria-label="과목">
          {['', ...SUBJECTS].map((s) => (
            <button key={s} aria-pressed={subject === s} onClick={() => set('subject', s)}>
              {s || '전체'}
            </button>
          ))}
        </div>
        <div className="filter-side">
          <select value={grade} onChange={(e) => set('grade', e.target.value)} aria-label="검수 등급">
            <option value="">모든 등급</option>
            {GRADES.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
          <select value={sort} onChange={(e) => set('sort', e.target.value === 'new' ? '' : e.target.value)} aria-label="정렬">
            {Object.entries(SORTS).map(([key, [label]]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          <label className="check">
            <input type="checkbox" checked={all} onChange={(e) => set('all', e.target.checked ? '1' : '')} />
            팔린 책도 보기
          </label>
        </div>
      </div>

      {!books ? (
        <BookGridSkeleton />
      ) : list.length ? (
        <>
          <p className="count">{list.length}권</p>
          <div className="book-grid">
            {list.map((b) => (
              <BookCard key={b.id} book={b} />
            ))}
          </div>
        </>
      ) : (
        <Empty title={needle ? `‘${q}’ 검색 결과가 없습니다` : '조건에 맞는 책이 없습니다'}>
          {needle && <WishButton q={needle} />}
          <button className="btn btn-line" onClick={() => setParams({}, { replace: true })}>
            조건 지우기
          </button>
        </Empty>
      )}
    </div>
  );
}
