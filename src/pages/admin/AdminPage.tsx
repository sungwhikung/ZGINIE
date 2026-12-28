import { NavLink, useParams } from 'react-router';
import { Empty, LoginGate, PageHead } from '../../components/Layout.tsx';
import { useStore } from '../../lib/store.tsx';
import { AdminArticles, AdminBanners } from './AdminContent.tsx';
import { AdminBooks } from './AdminBooks.tsx';
import { AdminOrders, needsAction } from './AdminOrders.tsx';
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
  const { admin, orders, inquiries } = useStore();
  if (!admin)
    return (
      <Empty title="동아리 관리자만 볼 수 있습니다">
        <p>관리자 이메일은 GitHub 비밀키 ADMIN_EMAILS에서 정합니다.</p>
      </Empty>
    );
  const todo = orders?.filter(needsAction).length ?? 0;
  const waiting = inquiries?.filter((i) => i.status === '답변 대기').length ?? 0;
  const tabs: [string, string, number?][] = [
    ['orders', '주문', todo],
    ['books', '책'],
    ['articles', '위클리'],
    ['banners', '배너'],
    ['inquiries', '문의', waiting],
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
      {tab === 'books' ? (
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
        <AdminOrders />
      )}
    </>
  );
}
