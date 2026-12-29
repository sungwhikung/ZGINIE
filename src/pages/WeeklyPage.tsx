import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { won } from '../../shared/policy.ts';
import { Cover } from '../components/Book.tsx';
import { ShareButton } from '../components/Share.tsx';
import { Icon } from '../components/Icon.tsx';
import { Empty, PageHead } from '../components/Layout.tsx';
import { errorMessage, post } from '../lib/firebase.ts';
import { useStore } from '../lib/store.tsx';
import { useUi } from '../lib/ui.tsx';

export function WeeklyPage() {
  const { articles } = useStore();
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const list = (articles ?? []).filter(
    (a) => !needle || `${a.headline} ${a.subtitle} ${a.author} ${a.issue}`.toLowerCase().includes(needle),
  );
  return (
    <div className="wrap page weekly">
      <PageHead title="GINIE 위클리">
        <p>책과 사람, 과학과 인문 이야기를 매주 한 편씩 싣습니다.</p>
        <label className="search">
          <Icon name="search" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="기사 제목, 글쓴이, 호수" aria-label="기사 검색" />
        </label>
      </PageHead>
      {!articles ? (
        <p className="loading">불러오는 중</p>
      ) : list.length ? (
        <div className="article-list">
          {list.map((a) => (
            <Link key={a.id} to={`/weekly/${a.id}`}>
              <div>
                <small>
                  {a.issue} · {a.date}
                </small>
                <h2>{a.headline}</h2>
                <p>{a.subtitle}</p>
                <small>{a.author}</small>
              </div>
              {a.image && <img src={a.image} alt="" loading="lazy" />}
            </Link>
          ))}
        </div>
      ) : (
        <Empty title={needle ? '검색한 기사가 없습니다' : '아직 실린 기사가 없습니다'} />
      )}
    </div>
  );
}

export function ArticlePage() {
  const { id = '' } = useParams();
  const { articles, books, profile, checkingAccount, requireLogin } = useStore();
  const { toast } = useUi();
  const [busy, setBusy] = useState(false);
  const article = articles?.find((a) => a.id === id);

  if (!articles) return <p className="loading">불러오는 중</p>;
  if (!article)
    return (
      <div className="wrap solo">
        <Empty title="없는 기사입니다">
          <Link className="btn btn-primary" to="/weekly">
            위클리 보기
          </Link>
        </Empty>
      </div>
    );
  const liked = profile?.likedArticles.includes(id) ?? false;
  const related = books?.find((b) => b.id === article.relatedBookId);

  async function like() {
    if (!requireLogin()) return;
    setBusy(true);
    try {
      await post(`articles/${id}/like`);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="wrap page article">
      <Link to="/weekly" className="back">
        <Icon name="left" />
        GINIE 위클리
      </Link>
      <header>
        <small>
          {article.issue} · {article.date}
        </small>
        <PageHead title={article.headline} />
        <p className="deck">{article.subtitle}</p>
        <small>{article.author}</small>
      </header>
      {article.image && <img className="article-photo" src={article.image} alt="" />}
      {article.quote && <blockquote>{article.quote}</blockquote>}
      <div className="article-body">{article.body}</div>
      <div className="article-actions">
      <button className="btn btn-line like" aria-pressed={liked} disabled={busy || checkingAccount} onClick={() => void like()}>
        <Icon name="heart" filled={liked} />
        공감 {article.likes ?? 0}
      </button>
        <ShareButton title={article.headline} />
      </div>
      {related && (
        <Link to={`/books/${related.id}`} className="related">
          <span className="mini-cover">
            <Cover book={related} />
          </span>
          <span>
            <small>기사에 나온 책</small>
            <strong>{related.title}</strong>
            <span>{related.status === '판매중' ? won(related.price) : related.status}</span>
          </span>
          <Icon name="right" />
        </Link>
      )}
    </article>
  );
}
