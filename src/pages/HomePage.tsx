import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { SUBJECTS, matchesBook } from '../../shared/policy.ts';
import type { Banner, Book } from '../../shared/types.ts';
import { BookCard, BookGridSkeleton, Cover } from '../components/Book.tsx';
import { Icon } from '../components/Icon.tsx';
import { Empty } from '../components/Layout.tsx';
import { ClosedNote, Today } from '../components/Today.tsx';
import { useStore } from '../lib/store.tsx';

/** 이전 버전 배너가 저장한 화면 이름을 주소로 바꾼다. */
const VIEW_PATHS: Record<string, string> = { shop: '/books', magazine: '/weekly', guide: '/guide', mypage: '/my' };

export function HomePage() {
  const { books, banners, articles, settings, wishes } = useStore();
  const onSale = books?.filter((b) => b.status === '판매중') ?? [];
  // 바로 위 '새로 들어온 책'에 이미 보이는 책은 다시 보여 주지 않는다.
  const popular = onSale.slice(8).filter((b) => b.popular).slice(0, 4);
  const found = onSale.filter((b) => wishes.some((w) => matchesBook(b, w.q))).slice(0, 4);
  const [lead, ...rest] = articles ?? [];

  return (
    <>
      <Today />
      <Hero books={onSale} />
      <div className="wrap home-note" hidden={!onSale.length}>
        <ClosedNote />
      </div>
      {banners.length > 0 && <Banners banners={banners} />}

      {found.length > 0 && (
        <section className="wrap section">
          <div className="section-head">
            <h2>찾던 책이 들어왔습니다</h2>
            <Link to="/my/wishes">찾는 책 고치기</Link>
          </div>
          <div className="book-grid">
            {found.map((b) => (
              <BookCard key={b.id} book={b} />
            ))}
          </div>
        </section>
      )}

      <section className="wrap section">
        <div className="section-head">
          <h2>새로 들어온 책</h2>
          <Link to="/books">전체 보기</Link>
        </div>
        {!books ? (
          <BookGridSkeleton count={4} />
        ) : onSale.length ? (
          <div className="book-grid">
            {onSale.slice(0, 8).map((b) => (
              <BookCard key={b.id} book={b} />
            ))}
          </div>
        ) : (
          <Empty title="지금 판매 중인 책이 없습니다">
            <p>동아리가 검수를 마치는 대로 올라옵니다.</p>
          </Empty>
        )}
      </section>

      {popular.length > 0 && (
        <section className="wrap section">
          <div className="section-head">
            <h2>많이 찾는 교재</h2>
          </div>
          <div className="book-grid">
            {popular.map((b) => (
              <BookCard key={b.id} book={b} />
            ))}
          </div>
        </section>
      )}

      {lead && (
        <section className="weekly-front">
          <div className="wrap">
            <div className="masthead">
              <span>{lead.issue}</span>
              <h2>
                <Link to="/weekly">GINIE 위클리</Link>
              </h2>
              <span>{lead.date}</span>
            </div>
            <div className={`front-grid ${rest.length ? '' : 'single'}`}>
              <Link to={`/weekly/${lead.id}`} className="front-lead">
                {lead.image && <img src={lead.image} alt="" loading="lazy" />}
                <h3>{lead.headline}</h3>
                <p>{lead.subtitle}</p>
                <small>{lead.author}</small>
              </Link>
              {rest.length > 0 && (
                <div className="front-side">
                  {rest.slice(0, 3).map((a) => (
                    <Link key={a.id} to={`/weekly/${a.id}`}>
                      <small>{a.issue}</small>
                      <h3>{a.headline}</h3>
                      <p>{a.subtitle}</p>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      <section className="wrap section">
        <h2>책을 받기까지</h2>
        <ol className="steps">
          <li>
            <strong>책을 고릅니다</strong>
            <p>등급과 속지 사진을 보고 장바구니에 담으세요.</p>
          </li>
          <li>
            <strong>날짜를 정하고 입금합니다</strong>
            <p>4일 뒤부터 받을 수 있고, 받는 날 3일 전까지 입금하면 됩니다.</p>
          </li>
          <li>
            <strong>{settings.pickupPlace}에서 받습니다</strong>
            <p>정한 날 {settings.pickupTime}에 학번과 이름을 말해 주세요.</p>
          </li>
        </ol>
      </section>

      <section className="wrap section">
        <Link to="/sell" className="sell-cta">
          <div>
            <h2>다 본 책이 있나요?</h2>
            <p>사진을 찍어 보내 주세요. 동아리가 사거나 기부받아 다음 사람에게 전합니다.</p>
          </div>
          <span className="btn btn-primary">책 팔기·기부</span>
        </Link>
      </section>
    </>
  );
}

function Hero({ books }: { books: Book[] }) {
  const navigate = useNavigate();
  function search(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const q = String(new FormData(e.currentTarget).get('q') ?? '').trim();
    navigate(q ? `/books?q=${encodeURIComponent(q)}` : '/books');
  }
  return (
    <section className="hero">
      <div className="wrap hero-in">
        <div className="hero-text">
          <h1>
            다 본 책은
            <br />
            <mark>다음 사람</mark>에게
          </h1>
          <p>동아리가 한 권씩 검수한 우리 학교 중고책방입니다.</p>
          <form className="hero-search" onSubmit={search} role="search">
            <Icon name="search" />
            <input name="q" placeholder="책 제목, 저자, 과목" aria-label="책 검색" />
            <button>찾기</button>
          </form>
          <div className="chips on-blue">
            {SUBJECTS.map((s) => (
              <Link key={s} to={`/books?subject=${encodeURIComponent(s)}`}>
                {s}
              </Link>
            ))}
          </div>
        </div>
        {books.length > 0 && (
          <div className="hero-books">
            {books.slice(0, 3).map((b) => (
              <Link key={b.id} to={`/books/${b.id}`} aria-label={b.title}>
                <Cover book={b} />
              </Link>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function Banners({ banners }: { banners: Banner[] }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const count = banners.length;
  const current = banners[index % count]!;

  useEffect(() => {
    if (paused || count < 2) return;
    const t = setInterval(() => setIndex((i) => (i + 1) % count), 6000);
    return () => clearInterval(t);
  }, [paused, count]);

  return (
    <section className="wrap banner-area" aria-label="소식">
      <Link to={VIEW_PATHS[current.ctaView] ?? '/books'} className="banner">
        {current.image && <img src={current.image} alt="" />}
        <div>
          <small>{current.badge}</small>
          <strong>{current.title}</strong>
          <p>{current.subtitle}</p>
        </div>
        <span className="banner-cta">
          {current.ctaText || '자세히 보기'}
          <Icon name="right" />
        </span>
      </Link>
      {count > 1 && (
        <div className="banner-nav">
          <button className="icon-btn" onClick={() => setIndex((i) => (i + count - 1) % count)} aria-label="이전 소식">
            <Icon name="left" />
          </button>
          <span>
            {(index % count) + 1} / {count}
          </span>
          <button className="icon-btn" onClick={() => setIndex((i) => (i + 1) % count)} aria-label="다음 소식">
            <Icon name="right" />
          </button>
          <button className="icon-btn" onClick={() => setPaused((p) => !p)} aria-label={paused ? '자동 넘김 켜기' : '자동 넘김 멈추기'}>
            <Icon name={paused ? 'play' : 'pause'} />
          </button>
        </div>
      )}
    </section>
  );
}
