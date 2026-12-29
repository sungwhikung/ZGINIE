import { doc, getDoc } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { PhotoSlot } from '../../shared/types.ts';
import { BookCard, Cover, GradeRibbon, Price, coverImage } from '../components/Book.tsx';
import { Empty, PageHead } from '../components/Layout.tsx';
import { ShareButton } from '../components/Share.tsx';
import { ClosedNote } from '../components/Today.tsx';
import { WishButton } from '../components/Wish.tsx';
import { getBackend } from '../lib/firebase.ts';
import { useStore } from '../lib/store.tsx';
import { Modal, useUi } from '../lib/ui.tsx';

export const SLOTS: [PhotoSlot, string][] = [
  ['cover', '표지'],
  ['inside', '속지'],
  ['back', '뒷면'],
];

export function BookPage() {
  const { id = '' } = useParams();
  const { books, profile, settings, checkingAccount, toggleCart, requireLogin, saveProfile } = useStore();
  const { toast } = useUi();
  const navigate = useNavigate();
  const [photos, setPhotos] = useState<Partial<Record<PhotoSlot, string>>>({});
  const [slot, setSlot] = useState<PhotoSlot>('cover');
  const [zoom, setZoom] = useState(false);

  const book = books?.find((b) => b.id === id);
  const slotKey = book?.photoSlots?.join() ?? '';

  useEffect(() => {
    setSlot('cover');
    setPhotos({});
    if (!slotKey) return;
    let cancelled = false;
    for (const s of slotKey.split(',') as PhotoSlot[]) {
      getDoc(doc(getBackend().db, `bookPhotos/${id}_${s}`)).then(
        (snap) => {
          const image = snap.data()?.image as string | undefined;
          if (image && !cancelled) setPhotos((p) => ({ ...p, [s]: image }));
        },
        (err) => console.error('사진을 불러오지 못했습니다', err),
      );
    }
    return () => {
      cancelled = true;
    };
  }, [id, slotKey]);

  if (!books) return <p className="loading">불러오는 중</p>;
  if (!book)
    return (
      <div className="wrap solo">
        <Empty title="목록에서 내려간 책입니다">
          <Link className="btn btn-primary" to="/books">
            다른 책 보기
          </Link>
        </Empty>
      </div>
    );

  const image = (s: PhotoSlot) => photos[s] || book.photos?.[s] || (s === 'cover' ? coverImage(book) : '');
  const available = SLOTS.filter(([s]) => image(s));
  const inCart = profile?.cart.includes(book.id) ?? false;
  const onSale = book.status === '판매중';
  const related = books.filter((b) => b.id !== book.id && b.status === '판매중' && b.subject === book.subject).slice(0, 4);

  async function buyNow() {
    if (!requireLogin() || !profile) return;
    try {
      if (!inCart) await saveProfile({ cart: [book!.id, ...profile.cart].slice(0, 50) });
      navigate(`/cart?only=${book!.id}`);
    } catch {
      toast('장바구니에 담지 못했습니다. 다시 시도해 주세요.', 'error');
    }
  }

  const facts: [string, string | undefined][] = [
    ['과목', book.subject],
    ['발행연도', book.year],
    ['쪽수', book.pages],
    ['ISBN', book.isbn],
  ];

  return (
    <div className="wrap page">
      <div className="book-page">
        <div className="gallery">
          <button className="gallery-main" onClick={() => image(slot) && setZoom(true)} aria-label="사진 크게 보기">
            <Cover book={book} src={image(slot) || undefined} />
          </button>
          {available.length > 1 && (
            <div className="gallery-tabs">
              {available.map(([s, label]) => (
                <button key={s} aria-pressed={slot === s} onClick={() => setSlot(s)}>
                  <img src={image(s)} alt="" />
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="book-info">
          <div className="book-title">
            <GradeRibbon grade={book.grade} />
            <PageHead title={book.title} />
          </div>
          <p className="book-meta">{book.author}</p>
          <Price book={book} large />

          <dl className="report">
            <div>
              <dt>필기</dt>
              <dd>{book.writingLevel || '검수 완료'}</dd>
            </div>
            <div>
              <dt>표지·제본</dt>
              <dd>{book.coverState || '양호'}</dd>
            </div>
            <div>
              <dt>검수 의견</dt>
              <dd>{book.inspectionNote || '동아리가 검수한 책입니다.'}</dd>
            </div>
          </dl>

          <div className="buy">
            {onSale ? (
              <>
                <button className="btn btn-line" disabled={checkingAccount} onClick={() => void toggleCart(book.id)}>
                  {inCart ? '장바구니에서 빼기' : '장바구니 담기'}
                </button>
                <button className="btn btn-primary" disabled={checkingAccount} onClick={() => void buyNow()}>
                  바로 구매
                </button>
              </>
            ) : (
              <>
                <button className="btn btn-primary" disabled>
                  {book.status}
                </button>
                <WishButton q={book.title} className="btn btn-line" />
              </>
            )}
          </div>
          {onSale && <ClosedNote />}
          <p className="hint">
            {settings.pickupPlace}에서 {settings.pickupTime}에 받습니다. 수령일 전날까지 직접 취소할 수 있습니다.{' '}
            <Link to="/guide/refund">취소·환불 규정</Link>
          </p>
          <ShareButton title={book.title} />
        </div>
      </div>

      <div className="book-body">
        <section>
          <h2>책 소개</h2>
          <p className="prose">{book.description || '등록된 소개가 없습니다.'}</p>
        </section>
        {!!book.toc?.length && (
          <section>
            <h2>목차</h2>
            <ul className="toc">
              {book.toc.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          </section>
        )}
        <section>
          <h2>책 정보</h2>
          <dl className="facts">
            {facts.map(([k, v]) =>
              v ? (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ) : null,
            )}
          </dl>
        </section>
      </div>

      {related.length > 0 && (
        <section className="section">
          <h2>같은 과목의 책</h2>
          <div className="book-grid">
            {related.map((b) => (
              <BookCard key={b.id} book={b} />
            ))}
          </div>
        </section>
      )}

      <Modal open={zoom} onClose={() => setZoom(false)} title={`${book.title} ${SLOTS.find(([s]) => s === slot)?.[1]}`}>
        <img className="zoomed" src={image(slot)} alt={book.title} />
      </Modal>
    </div>
  );
}
