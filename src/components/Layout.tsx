import { useEffect, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import logo from '../assets/logo.svg';
import { useStore } from '../lib/store.tsx';
import { useUi } from '../lib/ui.tsx';
import { Icon } from './Icon.tsx';

export function Layout({ children }: { children: ReactNode }) {
  const { user, profile, admin, business } = useStore();
  const { setLoginOpen } = useUi();
  const { pathname } = useLocation();
  const cartCount = profile?.cart.length ?? 0;

  useEffect(() => {
    // 최신 크롬의 scrollTo는 Promise를 돌려주므로 정리 함수로 넘어가지 않게 감싼다.
    void window.scrollTo(0, 0);
  }, [pathname]);

  const cartLabel = cartCount ? `장바구니 ${cartCount}권` : '장바구니';
  return (
    <>
      <a className="skip" href="#main">
        본문으로 건너뛰기
      </a>
      <header className="top">
        <div className="wrap top-in">
          <Link to="/" className="brand">
            <img src={logo} alt="" width="26" height="27" />
            GINIE
          </Link>
          <nav className="top-nav" aria-label="주 메뉴">
            <NavLink to="/books">책방</NavLink>
            <NavLink to="/weekly">위클리</NavLink>
            <NavLink to="/sell">책 팔기</NavLink>
            <NavLink to="/guide">안내</NavLink>
            {admin && <NavLink to="/admin">동아리 관리</NavLink>}
          </nav>
          <div className="top-side">
            {admin && (
              <Link to="/admin" className="btn btn-line btn-small admin-link">
                동아리 관리
              </Link>
            )}
            <Link to="/cart" className="icon-btn cart-link" aria-label={cartLabel}>
              <Icon name="bag" />
              {cartCount > 0 && <b>{cartCount}</b>}
            </Link>
            {user ? (
              <Link to="/my" className="btn btn-line btn-small">
                {profile?.displayName || '내 정보'}
              </Link>
            ) : (
              <button className="btn btn-primary btn-small" disabled={user === undefined} onClick={() => setLoginOpen(true)}>
                로그인
              </button>
            )}
          </div>
        </div>
      </header>

      <main id="main">{children}</main>

      <footer className="foot">
        <div className="wrap foot-in">
          <nav aria-label="약관과 안내">
            <Link to="/guide/terms">이용약관</Link>
            <Link to="/guide/privacy">
              <strong>개인정보 처리방침</strong>
            </Link>
            <Link to="/guide/refund">취소·환불 규정</Link>
            <Link to="/guide/grades">검수 기준</Link>
            <Link to="/sell">책 팔기·기부</Link>
            {admin && <Link to="/admin">동아리 관리</Link>}
          </nav>
          <address>
            {business.name ? (
              <>
                {[
                  business.name,
                  business.representative && `대표 ${business.representative}`,
                  business.bizNumber && `사업자등록번호 ${business.bizNumber}`,
                  business.mailOrderNumber && `통신판매업신고 ${business.mailOrderNumber}`,
                  business.address,
                  business.phone,
                  business.email,
                ]
                  .filter(Boolean)
                  .map((t) => (
                    <span key={t}>{t}</span>
                  ))}
              </>
            ) : (
              <span>GINIE 학교협동조합 중고책방</span>
            )}
          </address>
        </div>
      </footer>

      <nav className="tabbar" aria-label="하단 메뉴">
        <NavLink to="/" end>
          <Icon name="home" />홈
        </NavLink>
        <NavLink to="/books">
          <Icon name="books" />
          책방
        </NavLink>
        <NavLink to="/weekly">
          <Icon name="paper" />
          위클리
        </NavLink>
        <NavLink to="/cart" aria-label={cartLabel}>
          <span className="tab-badge">
            <Icon name="bag" />
            {cartCount > 0 && <b>{cartCount}</b>}
          </span>
          장바구니
        </NavLink>
        <NavLink to="/my">
          <Icon name="user" />내 정보
        </NavLink>
      </nav>
    </>
  );
}

export function PageHead({ title, children }: { title: string; children?: ReactNode }) {
  useEffect(() => {
    document.title = `${title} | GINIE`;
    return () => {
      document.title = 'GINIE 우리 학교 중고책방';
    };
  }, [title]);
  return (
    <div className="page-head">
      <h1>{title}</h1>
      {children}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <img src={logo} alt="" width="34" height="35" />
      <strong>{title}</strong>
      {children}
    </div>
  );
}

/** 내 정보를 기다리는 동안, 또는 받지 못했을 때. 실패를 ‘내역 없음’으로 보여 주지 않는다. */
export function Waiting() {
  const { loadFailed } = useStore();
  if (!loadFailed) return <p className="loading">불러오는 중</p>;
  return (
    <Empty title="내역을 불러오지 못했습니다">
      <p>주문과 문의는 그대로 있습니다. 잠시 후 다시 열어 주세요.</p>
      <button className="btn btn-primary" onClick={() => location.reload()}>
        다시 열기
      </button>
    </Empty>
  );
}

/** 로그인해야 볼 수 있는 화면을 감싼다. */
export function LoginGate({ children, reason }: { children: ReactNode; reason: string }) {
  const { user, profile } = useStore();
  const { setLoginOpen } = useUi();
  if (user === undefined) return <p className="loading">불러오는 중</p>;
  if (user && !profile) return <Waiting />;
  if (!user)
    return (
      <Empty title={reason}>
        <p>학교 구글 계정으로 로그인해 주세요.</p>
        <button className="btn btn-primary" onClick={() => setLoginOpen(true)}>
          로그인
        </button>
      </Empty>
    );
  return children;
}
