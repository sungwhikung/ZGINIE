import { Link } from 'react-router';
import { discountRate, won } from '../../shared/policy.ts';
import type { Book } from '../../shared/types.ts';

export function coverImage(book: Pick<Book, 'thumb' | 'photos'>): string {
  return book.thumb || book.photos?.cover || '';
}

const HUES: Record<string, string> = {
  국어: 'c-korean',
  수학: 'c-math',
  영어: 'c-english',
  과학: 'c-science',
  '사회/역사': 'c-social',
  '문학/교양': 'c-liberal',
};

/** 표지 사진. 사진이 없으면 과목 색의 표지를 그려 준다. */
export function Cover({ book, src }: { book: Pick<Book, 'title' | 'author' | 'subject' | 'thumb' | 'photos'>; src?: string }) {
  const image = src ?? coverImage(book);
  if (image) return <img className="cover" src={image} alt={`${book.title} 표지`} loading="lazy" />;
  return (
    <div className={`cover cover-drawn ${HUES[book.subject] ?? 'c-liberal'}`} role="img" aria-label={`${book.title} (사진 없음)`}>
      <span className="cover-subject">{book.subject}</span>
      <strong>{book.title}</strong>
      <span className="cover-author">{book.author}</span>
    </div>
  );
}

export function GradeRibbon({ grade }: { grade: string }) {
  const level = { 최상: 'g1', 상: 'g2', 중: 'g3' }[grade] ?? 'g2';
  return (
    <span className={`ribbon ${level}`}>
      <span className="sr">검수 등급 </span>
      {grade || '검수'}
    </span>
  );
}

export function Price({ book, large }: { book: Book; large?: boolean }) {
  const rate = discountRate(book);
  return (
    <p className={`price ${large ? 'large' : ''}`}>
      {rate > 0 && <mark>{rate}%</mark>}
      <strong>{won(book.price)}</strong>
      {rate > 0 && (
        <s>
          <span className="sr">정가 </span>
          {won(book.originalPrice)}
        </s>
      )}
    </p>
  );
}

export function BookCard({ book }: { book: Book }) {
  const sold = book.status !== '판매중';
  return (
    <Link to={`/books/${book.id}`} className={`book-card ${sold ? 'sold' : ''}`}>
      <div className="book-art">
        <Cover book={book} />
        <GradeRibbon grade={book.grade} />
        {sold && <span className="sold-label">{book.status}</span>}
      </div>
      <h3>{book.title}</h3>
      <p className="book-meta">
        {book.subject} · {book.author}
      </p>
      <Price book={book} />
    </Link>
  );
}

export function BookGridSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div className="book-grid" aria-busy="true" aria-label="책을 불러오는 중">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="skeleton">
          <div />
          <i />
          <i />
        </div>
      ))}
    </div>
  );
}
