import { lazy, Suspense } from 'react';
import { Link, Route, Routes } from 'react-router';
import { LoginModal, Onboarding } from './components/Account.tsx';
import { Empty, Layout } from './components/Layout.tsx';
import { useStore } from './lib/store.tsx';
import { BookPage } from './pages/BookPage.tsx';
import { CartPage } from './pages/CartPage.tsx';
import { GuidePage } from './pages/GuidePage.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { MyPage } from './pages/MyPage.tsx';
import { PayPage } from './pages/PayPage.tsx';
import { PayDonePage, PayFailPage } from './pages/PayResult.tsx';
import { ShopPage } from './pages/ShopPage.tsx';
import { ArticlePage, WeeklyPage } from './pages/WeeklyPage.tsx';

const AdminPage = lazy(() => import('./pages/admin/AdminPage.tsx'));

export function App() {
  const { status } = useStore();

  if (status === 'unconfigured')
    return (
      <main className="wrap solo">
        <Empty title="사이트 설정이 아직 끝나지 않았습니다">
          <p>GitHub 래포에 비밀키를 넣고 배포를 다시 실행하면 열립니다. 방법은 README에 있습니다.</p>
        </Empty>
      </main>
    );
  if (status === 'offline')
    return (
      <main className="wrap solo">
        <Empty title="서버에 연결하지 못했습니다">
          <p>인터넷 연결을 확인한 뒤 다시 열어 주세요.</p>
          <button className="btn btn-primary" onClick={() => location.reload()}>
            다시 열기
          </button>
        </Empty>
      </main>
    );

  return (
    <Layout>
      <Suspense fallback={<p className="loading">불러오는 중</p>}>
        <Routes>
          <Route index element={<HomePage />} />
          <Route path="books" element={<ShopPage />} />
          <Route path="books/:id" element={<BookPage />} />
          <Route path="weekly" element={<WeeklyPage />} />
          <Route path="weekly/:id" element={<ArticlePage />} />
          <Route path="guide/:tab?" element={<GuidePage />} />
          <Route path="cart" element={<CartPage />} />
          <Route path="pay/done" element={<PayDonePage />} />
          <Route path="pay/fail" element={<PayFailPage />} />
          <Route path="pay/:orderId" element={<PayPage />} />
          <Route path="my/:tab?" element={<MyPage />} />
          <Route path="admin/:tab?" element={<AdminPage />} />
          <Route
            path="*"
            element={
              <div className="wrap solo">
                <Empty title="없는 페이지입니다">
                  <Link className="btn btn-primary" to="/">
                    홈으로
                  </Link>
                </Empty>
              </div>
            }
          />
        </Routes>
      </Suspense>
      <LoginModal />
      <Onboarding />
    </Layout>
  );
}
