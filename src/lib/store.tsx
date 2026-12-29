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
import { DEFAULT_SETTINGS, LEGACY_STATUS, OPEN_STATUSES, normalizeOrder, shopInfo } from '../../shared/policy.ts';
import type {
  Article,
  Banner,
  Book,
  BusinessInfo,
  Catalog,
  Inquiry,
  Order,
  PublicConfig,
  Restriction,
  ShopInfo,
  ShopSettings,
  UserProfile,
  Wish,
} from '../../shared/types.ts';
import { changes, connect, errorMessage, getBackend, post, retry } from './firebase.ts';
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
  /** 로그인 여부와 회원 정보를 확인하는 중 */
  checkingAccount: boolean;
  /** 첫 데이터가 도착하기 전에는 null */
  books: Book[] | null;
  banners: Banner[];
  articles: Article[] | null;
  settings: ShopSettings;
  /** 지금 주문을 받는지 */
  open: boolean;
  business: BusinessInfo;
  orders: Order[] | null;
  inquiries: Inquiry[] | null;
  /** 내 정보나 주문, 문의를 받지 못했다. */
  loadFailed: boolean;
  restriction: Restriction | null;
  wishes: Wish[];
  /** 동아리가 가져와 달라고 답한 내 책 신청 수 */
  acceptedOffers: number;
  saveWish: (q: string, remove?: boolean) => Promise<void>;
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

/** 화면을 보고 있는 동안 목록을 다시 확인하는 간격. 바뀌지 않았으면 서버가 내용을 보내지 않는다. */
const CATALOG_POLL_MS = 120_000;

const byNewest = <T extends { createdAt?: number }>(a: T, b: T) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0);

/** 이 옵션이 있어야 연결이 돌아왔을 때 내용이 그대로여도 다시 알려 준다. */
const LIVE = { includeMetadataChanges: true };

function listen<T>(q: Query<DocumentData>, set: (rows: T[]) => void, failed: () => void): () => void {
  return onSnapshot(
    q,
    LIVE,
    (snap) => {
      // 서버에 닿지 못하면 Firestore는 '비어 있음'을 준다. 정말 없는 것과 구분한다.
      if (snap.metadata.fromCache && snap.empty) failed();
      else set(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as T));
    },
    (err) => {
      console.error('구독 실패', err);
      failed();
    },
  );
}

/** 문서 하나를 구독한다. 서버에 닿지 못했을 때는 문서가 없다고 하지 않고 failed를 부른다. */
function listenDoc(path: string, set: (data: DocumentData | undefined) => void, failed: () => void = () => {}): () => void {
  return onSnapshot(
    doc(getBackend().db, path),
    LIVE,
    (snap) => (snap.metadata.fromCache && !snap.exists() ? failed() : set(snap.data())),
    (err) => {
      console.error('구독 실패', path, err);
      failed();
    },
  );
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const { toast, setLoginOpen } = useUi();
  const [status, setStatus] = useState<Status>('loading');
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [admin, setAdmin] = useState(false);
  const [wishes, setWishes] = useState<Wish[]>([]);
  const [adminCheck, setAdminCheck] = useState<Store['adminCheck']>('checking');
  const [rawProfile, setRawProfile] = useState<Partial<UserProfile> | null>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [books, setBooks] = useState<Book[] | null>(null);
  const [banners, setBanners] = useState<Banner[]>([]);
  const [articles, setArticles] = useState<Article[] | null>(null);
  const [shop, setShop] = useState<Partial<ShopInfo>>({});
  /** 계좌까지 든 설정은 로그인해야 받는다. */
  const [saved, setSettings] = useState<ShopSettings | null>(null);
  const [acceptedOffers, setAcceptedOffers] = useState(0);
  const [business, setBusiness] = useState<BusinessInfo>(EMPTY_BUSINESS);
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [inquiries, setInquiries] = useState<Inquiry[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [profileFailed, setProfileFailed] = useState(false);
  const [restriction, setRestriction] = useState<Restriction | null>(null);

  // 서버 연결, 누구나 보는 데이터
  useEffect(() => {
    const stops: (() => void)[] = [];
    let cancelled = false;
    connect().then(
      (backend) => {
        if (cancelled) return;
        if (!backend) return setStatus('unconfigured');
        const { auth, config: cfg } = backend;
        setConfig(cfg);
        setStatus('ready');
        stops.push(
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

  // 책, 배너, 위클리, 판매자 정보. 서버가 모아 둔 목록 하나를 받는다.
  useEffect(() => {
    if (status !== 'ready') return;
    let cancelled = false;
    let etag = '';
    let last = 0;
    async function load() {
      last = Date.now();
      const res = await fetch('/api/catalog');
      if (!res.ok) throw new Error(`catalog ${res.status}`);
      const next = res.headers.get('ETag') ?? '';
      const data = (await res.json()) as Catalog;
      if (cancelled || (next && next === etag)) return;
      etag = next;
      setBooks(data.books.sort(byNewest));
      setBanners(data.banners.sort(byNewest).reverse());
      setArticles(data.articles.sort(byNewest));
      setBusiness({ ...EMPTY_BUSINESS, ...data.business });
      setShop(data.shop ?? {});
    }
    const refresh = () => void load().catch((err) => console.error('목록을 새로 받지 못했습니다', err));
    const onVisible = () => document.visibilityState === 'visible' && Date.now() - last > 20_000 && refresh();
    retry(load).catch((err) => {
      console.error('목록을 받지 못했습니다', err);
      if (!cancelled) setStatus('offline');
    });
    const timer = setInterval(() => document.visibilityState === 'visible' && refresh(), CATALOG_POLL_MS);
    document.addEventListener('visibilitychange', onVisible);
    changes.addEventListener('catalog', refresh);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      changes.removeEventListener('catalog', refresh);
    };
  }, [status]);

  // 내 정보
  const uid = user?.uid;
  const email = user?.email?.toLowerCase() ?? '';
  useEffect(() => {
    setAdmin(false);
    setWishes([]);
    setAdminCheck('checking');
    setRawProfile(null);
    setProfileLoaded(false);
    setRestriction(null);
    setSettings(null);
    setAcceptedOffers(0);
    setProfileFailed(false);
    if (!uid) return;
    let cancelled = false;
    post<{ admin: boolean; wishes: Wish[]; acceptedOffers: number }>('session').then(
      (s) => {
        if (cancelled) return;
        setAdmin(s.admin);
        setWishes(s.wishes);
        setAcceptedOffers(s.acceptedOffers);
        setAdminCheck('done');
      },
      (err: unknown) => {
        if (cancelled) return;
        setAdminCheck({ error: errorMessage(err) });
        toast(errorMessage(err), 'error');
      },
    );
    const stops = [
      listenDoc(
        `users/${email}`,
        (data) => {
          setRawProfile(data ?? null);
          setProfileLoaded(true);
          setProfileFailed(false);
        },
        () => setProfileFailed(true),
      ),
      listenDoc('settings/main', (data) => setSettings({ ...DEFAULT_SETTINGS, ...(data as Partial<ShopSettings>) })),
      listenDoc(`restrictions/${email}`, (data) => setRestriction((data as Restriction | undefined) ?? null)),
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
    setLoadFailed(false);
    const failed = () => setLoadFailed(true);
    if (!uid) return;
    const { db } = getBackend();
    const recent = (name: string, n: number) => query(collection(db, name), orderBy('createdAtMs', 'desc'), limit(n));
    const mine = (name: string, field: string) => query(collection(db, name), where(field, '==', email));
    const newest = (a: { createdAtMs: number }, b: { createdAtMs: number }) => b.createdAtMs - a.createdAtMs;
    type Row = Record<string, unknown> & { id: string };
    // 관리자는 최근 주문에 더해, 오래됐어도 아직 끝나지 않은 주문을 빠짐없이 본다.
    const open = Object.keys(LEGACY_STATUS).filter((s) => OPEN_STATUSES.includes(LEGACY_STATUS[s]!));
    const sources = admin
      ? [recent('orders', 200), query(collection(db, 'orders'), where('status', 'in', [...OPEN_STATUSES, ...open]))]
      : [mine('orders', 'buyerEmail')];
    const parts: (Row[] | null)[] = sources.map(() => null);
    const stops = [
      ...sources.map((source, i) =>
        listen<Row>(source, (rows) => {
          parts[i] = rows;
          if (parts.some((p) => !p)) return;
          setLoadFailed(false);
          const byId = new Map(parts.flatMap((p) => p!).map((r) => [r.id, normalizeOrder(r.id, r)]));
          setOrders([...byId.values()].sort(newest));
        }, failed),
      ),
      listen<Inquiry>(admin ? recent('inquiries', 200) : mine('inquiries', 'userEmail'), (rows) => setInquiries(rows.sort(newest)), failed),
    ];
    return () => stops.forEach((stop) => stop());
  }, [uid, email, admin]);

  const { pickupPlace, pickupTime } = shop;
  const settings = useMemo<ShopSettings>(
    () => saved ?? { ...DEFAULT_SETTINGS, ...(pickupPlace && { pickupPlace }), ...(pickupTime && { pickupTime }) },
    [saved, pickupPlace, pickupTime],
  );
  // 아직 모를 때는 문을 닫았다고 말하지 않는다.
  const open = saved ? shopInfo(saved).open : (shop.open ?? true);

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

  const saveWish = useCallback(async (q: string, remove = false) => {
    const { wishes: next } = await post<{ wishes: Wish[] }>('wishes', { q, remove });
    setWishes(next);
  }, []);

  const checkingAccount = user === undefined || (!!user && !profileLoaded);
  const requireLogin = useCallback(() => {
    if (profile) return true;
    if (checkingAccount) toast('로그인 정보를 확인하고 있습니다. 잠시 후 다시 눌러 주세요.');
    else if (!user) setLoginOpen(true);
    return false;
  }, [profile, checkingAccount, user, setLoginOpen, toast]);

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
    checkingAccount,
    books,
    banners,
    articles,
    settings,
    open,
    business,
    orders,
    inquiries,
    loadFailed: loadFailed || (profileFailed && !profileLoaded),
    restriction,
    wishes,
    acceptedOffers,
    saveWish,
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
