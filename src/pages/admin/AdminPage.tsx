import { NavLink, useParams } from 'react-router';
import { Empty, LoginGate, PageHead } from '../../components/Layout.tsx';
import { useStore } from '../../lib/store.tsx';
import { AdminArticles, AdminBanners } from './AdminContent.tsx';
import { AdminBooks } from './AdminBooks.tsx';
import { AdminOrders, needsAction } from './AdminOrders.tsx';
import { AdminOffers } from './AdminOffers.tsx';
import { AdminSales } from './AdminSales.tsx';
import { SetupGuide } from './SetupGuide.tsx';
import { PickupList } from './PickupList.tsx';
import { AdminInquiries, AdminSettings } from './AdminDesk.tsx';

export default function AdminPage() {
  return (
    <div className="wrap page admin">
      <LoginGate reason="동아리 관리자만 볼 수 있습니다">
        <Admin />
      </LoginGate>
    </div>
  );
}

function Admin() {
  const { tab = 'orders' } = useParams();
  const { admin, adminCheck, user, orders, inquiries } = useStore();
  if (adminCheck === 'checking') return <p className="loading">불러오는 중</p>;
  if (adminCheck !== 'done')
    return (
      <Empty title="관리자인지 확인하지 못했습니다">
        <p>{adminCheck.error}</p>
      </Empty>
    );
  if (!admin)
    return (
      <Empty title="동아리 관리자만 볼 수 있습니다">
        <p>
          지금 <strong>{user?.email}</strong> 계정으로 로그인했습니다.
        </p>
        <p>이 주소가 GitHub 비밀키 ADMIN_EMAILS에 있어야 하고, 비밀키를 고친 뒤에는 배포를 다시 실행해야 합니다.</p>
      </Empty>
    );
  const todo = orders?.filter(needsAction).length ?? 0;
  const waiting = inquiries?.filter((i) => i.status === '답변 대기').length ?? 0;
  const tabs: [string, string, number?][] = [
    ['orders', '주문', todo],
    ['books', '책'],
    ['offers', '신청'],
    ['articles', '위클리'],
    ['banners', '배너'],
    ['inquiries', '문의', waiting],
    ['sales', '정산'],
    ['settings', '설정'],
  ];
  return (
    <>
      <PageHead title="동아리 관리" />
      <nav className="tabs" aria-label="동아리 관리">
        {tabs.map(([key, label, count]) => (
          <NavLink key={key} to={`/admin/${key}`} className={tab === key ? 'active' : ''}>
            {label}
            {!!count && <b className="count-badge">{count}</b>}
          </NavLink>
        ))}
      </nav>
      {tab === 'pickup' ? (
        <PickupList />
      ) : tab === 'offers' ? (
        <AdminOffers />
      ) : tab === 'sales' ? (
        <AdminSales />
      ) : tab === 'books' ? (
        <AdminBooks />
      ) : tab === 'articles' ? (
        <AdminArticles />
      ) : tab === 'banners' ? (
        <AdminBanners />
      ) : tab === 'inquiries' ? (
        <AdminInquiries />
      ) : tab === 'settings' ? (
        <AdminSettings />
      ) : (
        <>
          <SetupGuide />
          <AdminOrders />
        </>
      )}
    </>
  );
}
