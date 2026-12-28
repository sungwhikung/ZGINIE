import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  where,
  type DocumentData,
  type Query,
} from 'firebase/firestore';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { DEFAULT_SETTINGS, normalizeOrder } from '../../shared/policy.ts';
import type {
  Article,
  Banner,
  Book,
  BusinessInfo,
  Inquiry,
  Order,
  PublicConfig,
  Restriction,
  ShopSettings,
  UserProfile,
} from '../../shared/types.ts';
import { connect, errorMessage, getBackend, post } from './firebase.ts';
import { useUi } from './ui.tsx';

type Status = 'loading' | 'ready' | 'unconfigured' | 'offline';

interface Store {
  status: Status;
  config: PublicConfig | null;
  /** 로그인 여부를 아직 모르면 undefined */
  user: User | null | undefined;
  admin: boolean;
  /** 관리자인지 서버에 물어본 결과. 실패했으면 이유를 담는다. */
  adminCheck: 'checking' | 'done' | { error: string };
  /** 약관에 동의하고 정보를 입력한 회원만 값이 있다. */
  profile: UserProfile | null;
  needsOnboarding: boolean;
  /** 첫 데이터가 도착하기 전에는 null */
  books: Book[] | null;
  banners: Banner[];
  articles: Article[] | null;
  settings: ShopSettings;
  business: BusinessInfo;
  orders: Order[] | null;
  inquiries: Inquiry[] | null;
  restriction: Restriction | null;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  saveProfile: (patch: Partial<UserProfile>) => Promise<void>;
  /** 로그인하지 않았으면 로그인 창을 열고 false */
  requireLogin: () => boolean;
  toggleCart: (bookId: string) => Promise<void>;
}

const StoreContext = createContext<Store | null>(null);

const EMPTY_BUSINESS: BusinessInfo = {
  name: '',
  representative: '',
  bizNumber: '',
  mailOrderNumber: '',
  address: '',
  phone: '',
  email: '',
  privacyOfficer: '',
};

const byNewest = <T extends { createdAt?: number }>(a: T, b: T) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0);

function listen<T>(q: Query<DocumentData>, set: (rows: T[]) => void): () => void {
  return onSnapshot(
    q,
    (snap) => set(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as T)),
    (err) => {
      console.error('구독 실패', err);
      set([]);
    },
  );
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const { toast, setLoginOpen } = useUi();
  const [status, setStatus] = useState<Status>('loading');
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [admin, setAdmin] = useState(false);
  const [adminCheck, setAdminCheck] = useState<Store['adminCheck']>('checking');
  const [rawProfile, setRawProfile] = useState<Partial<UserProfile> | null>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [books, setBooks] = useState<Book[] | null>(null);
  const [banners, setBanners] = useState<Banner[]>([]);
  const [articles, setArticles] = useState<Article[] | null>(null);
  const [settings, setSettings] = useState<ShopSettings>(DEFAULT_SETTINGS);
  const [business, setBusiness] = useState<BusinessInfo>(EMPTY_BUSINESS);
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [inquiries, setInquiries] = useState<Inquiry[] | null>(null);
  const [restriction, setRestriction] = useState<Restriction | null>(null);

  // 서버 연결, 누구나 보는 데이터
  useEffect(() => {
    const stops: (() => void)[] = [];
    let cancelled = false;
    connect().then(
      (backend) => {
        if (cancelled) return;
        if (!backend) return setStatus('unconfigured');
        const { auth, db, config: cfg } = backend;
        setConfig(cfg);
        setStatus('ready');
        stops.push(
          listen<Book>(collection(db, 'books'), (rows) => setBooks(rows.sort(byNewest))),
          listen<Banner>(collection(db, 'banners'), (rows) => setBanners(rows.sort(byNewest).reverse())),
          listen<Article>(collection(db, 'articles'), (rows) => setArticles(rows.sort(byNewest))),
          onSnapshot(
            doc(db, 'settings/business'),
            (s) => setBusiness({ ...EMPTY_BUSINESS, ...(s.data() as Partial<BusinessInfo>) }),
            () => {},
          ),
          onAuthStateChanged(auth, async (next) => {
            const email = next?.email?.toLowerCase() ?? '';
            if (next && !email.endsWith(`@${cfg.schoolDomain}`)) {
              await firebaseSignOut(auth);
              toast(`학교 구글 계정(@${cfg.schoolDomain})으로만 로그인할 수 있습니다.`, 'error');
              return;
            }
            setUser(next);
          }),
        );
      },
      () => !cancelled && setStatus('offline'),
    );
    return () => {
      cancelled = true;
      stops.forEach((stop) => stop());
    };
  }, [toast]);

  // 내 정보
  const uid = user?.uid;
  const email = user?.email?.toLowerCase() ?? '';
  useEffect(() => {
    setAdmin(false);
    setAdminCheck('checking');
    setRawProfile(null);
    setProfileLoaded(false);
    setRestriction(null);
    setSettings(DEFAULT_SETTINGS);
    if (!uid) return;
    const { db } = getBackend();
    let cancelled = false;
    post<{ admin: boolean }>('session').then(
      (s) => {
        if (cancelled) return;
        setAdmin(s.admin);
        setAdminCheck('done');
      },
      (err: unknown) => {
        if (cancelled) return;
        setAdminCheck({ error: errorMessage(err) });
        toast(errorMessage(err), 'error');
      },
    );
    const stops = [
      onSnapshot(
        doc(db, `users/${email}`),
        (s) => {
          setRawProfile(s.data() ?? null);
          setProfileLoaded(true);
        },
        (err) => console.error('내 정보 구독 실패', err),
      ),
      onSnapshot(
        doc(db, 'settings/main'),
        (s) => setSettings({ ...DEFAULT_SETTINGS, ...(s.data() as Partial<ShopSettings>) }),
        (err) => console.error('설정 구독 실패', err),
      ),
      onSnapshot(
        doc(db, `restrictions/${email}`),
        (s) => setRestriction((s.data() as Restriction | undefined) ?? null),
        () => {},
      ),
    ];
    return () => {
      cancelled = true;
      stops.forEach((stop) => stop());
    };
  }, [uid, email, toast]);

  // 주문과 문의: 학생은 자기 것만, 관리자는 전체
  useEffect(() => {
    setOrders(null);
    setInquiries(null);
    if (!uid) return;
    const { db } = getBackend();
    const all = (name: string) => query(collection(db, name), orderBy('createdAtMs', 'desc'), limit(300));
    const mine = (name: string, field: string) => query(collection(db, name), where(field, '==', email));
    const newest = (a: { createdAtMs: number }, b: { createdAtMs: number }) => b.createdAtMs - a.createdAtMs;
    const stops = [
      listen<Record<string, unknown> & { id: string }>(admin ? all('orders') : mine('orders', 'buyerEmail'), (rows) =>
        setOrders(rows.map((r) => normalizeOrder(r.id, r)).sort(newest)),
      ),
      listen<Inquiry>(admin ? all('inquiries') : mine('inquiries', 'userEmail'), (rows) => setInquiries(rows.sort(newest))),
    ];
    return () => stops.forEach((stop) => stop());
  }, [uid, email, admin]);

  const profile = useMemo<UserProfile | null>(() => {
    if (!rawProfile?.agreedAt) return null;
    return {
      email,
      displayName: rawProfile.displayName ?? '',
      gradeClass: rawProfile.gradeClass ?? '',
      studentId: rawProfile.studentId ?? '',
      cart: rawProfile.cart ?? [],
      likedArticles: rawProfile.likedArticles ?? [],
      agreedAt: rawProfile.agreedAt,
    };
  }, [rawProfile, email]);

  const signIn = useCallback(async () => {
    const { auth, config: cfg } = getBackend();
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ hd: cfg.schoolDomain, prompt: 'select_account' });
    await signInWithPopup(auth, provider);
  }, []);

  const signOut = useCallback(async () => {
    await firebaseSignOut(getBackend().auth);
  }, []);

  const saveProfile = useCallback(
    async (patch: Partial<UserProfile>) => {
      const base = {
        email,
        displayName: rawProfile?.displayName ?? '',
        gradeClass: rawProfile?.gradeClass ?? '',
        studentId: rawProfile?.studentId ?? '',
        cart: rawProfile?.cart ?? [],
      };
      await setDoc(doc(getBackend().db, `users/${email}`), { ...base, ...patch }, { merge: true });
    },
    [email, rawProfile],
  );

  const requireLogin = useCallback(() => {
    if (profile) return true;
    if (!user) setLoginOpen(true);
    return false;
  }, [profile, user, setLoginOpen]);

  const toggleCart = useCallback(
    async (bookId: string) => {
      if (!profile) {
        requireLogin();
        return;
      }
      const has = profile.cart.includes(bookId);
      try {
        await saveProfile({ cart: has ? profile.cart.filter((id) => id !== bookId) : [bookId, ...profile.cart].slice(0, 50) });
        toast(has ? '장바구니에서 뺐습니다.' : '장바구니에 담았습니다.');
      } catch (err) {
        toast(errorMessage(err), 'error');
      }
    },
    [profile, requireLogin, saveProfile, toast],
  );

  const value: Store = {
    status,
    config,
    user,
    admin,
    adminCheck,
    profile,
    needsOnboarding: !!user && profileLoaded && !profile,
    books,
    banners,
    articles,
    settings,
    business,
    orders,
    inquiries,
    restriction,
    signIn,
    signOut,
    saveProfile,
    requireLogin,
    toggleCart,
  };
  return <StoreContext value={value}>{children}</StoreContext>;
}

export function useStore(): Store {
  const store = useContext(StoreContext);
  if (!store) throw new Error('StoreProvider 밖에서 사용했습니다.');
  return store;
}
