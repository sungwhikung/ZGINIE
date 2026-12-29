export type BookStatus = '판매중' | '예약중' | '판매 완료';
export type PhotoSlot = 'cover' | 'inside' | 'back';

export interface Book {
  id: string;
  title: string;
  author: string;
  subject: string;
  originalPrice: number;
  price: number;
  grade: string;
  year?: string;
  pages?: string;
  isbn?: string;
  writingLevel?: string;
  coverState?: string;
  inspectionNote?: string;
  description?: string;
  toc?: string[];
  status: BookStatus;
  popular?: boolean;
  createdAt: number;
  /** 목록에서 쓰는 작은 표지. 큰 사진은 bookPhotos 컬렉션에 따로 저장한다. */
  thumb?: string;
  /** 큰 사진이 등록된 칸 */
  photoSlots?: PhotoSlot[];
  /** 이전 버전 GINIE가 저장하던 사진 형식 */
  photos?: Partial<Record<PhotoSlot, string>>;
  /** 이 책을 잡고 있는 주문. 서버만 쓴다. 공개 목록에서는 'held'로 가린다. */
  orderId?: string;
}

export interface Banner {
  id: string;
  badge: string;
  title: string;
  subtitle: string;
  ctaText: string;
  ctaView: string;
  image?: string;
  createdAt: number;
}

export interface Article {
  id: string;
  issue: string;
  date: string;
  author: string;
  headline: string;
  subtitle: string;
  quote?: string;
  relatedBookId?: string;
  body: string;
  image?: string;
  likes?: number;
  createdAt: number;
}

export interface Inquiry {
  id: string;
  userEmail: string;
  userName: string;
  category: string;
  title: string;
  content: string;
  status: '답변 대기' | '답변 완료';
  reply: string;
  createdAt: string;
  createdAtMs: number;
}

export type OrderStatus =
  | 'awaiting_deposit' // 입금 대기. 책을 잡아 둔다.
  | 'paid' // 입금 확인, 수령 대기
  | 'picked_up' // 수령 완료
  | 'refund_requested' // 학생이 환불 계좌를 적고 취소한 상태
  | 'refunded'
  | 'cancelled';

export interface OrderItem {
  bookId: string;
  title: string;
  price: number;
}

export interface Order {
  id: string;
  buyerEmail: string;
  buyerUid: string;
  studentId: string;
  /** 주문자 이름이자 입금자명 */
  buyerName: string;
  items: OrderItem[];
  bookIds: string[];
  total: number;
  status: OrderStatus;
  pickupDate: string;
  pickupPlace: string;
  createdAtMs: number;
  updatedAtMs: number;
  /** 입금하지 않으면 자동으로 풀리는 시각 */
  expiresAtMs: number;
  depositNotifiedAtMs?: number;
  paidAtMs?: number;
  pickedUpAtMs?: number;
  closedAtMs?: number;
  closeReason?: string;
  refundAccount?: string;
  noShow?: boolean;
  /** 이전 버전 GINIE의 주문 */
  legacy?: boolean;
}

/** 누구나 보는 데이터 묶음. /api/catalog 가 돌려준다. */
export interface Catalog {
  books: Book[];
  banners: Banner[];
  articles: Article[];
  business: Partial<BusinessInfo>;
  shop: Partial<ShopInfo>;
}

/** 로그인하지 않아도 보이는 가게 정보. 계좌번호는 로그인한 학생만 본다. */
export interface ShopInfo {
  pickupPlace: string;
  pickupTime: string;
  /** 지금 주문을 받는지 */
  open: boolean;
}

/** 주문을 누가 언제 어떻게 바꿨는지. 관리자만 본다. */
export interface OrderLog {
  orderId: string;
  action: string;
  /** 관리자 이메일, 또는 '학생', '자동' */
  by: string;
  at: number;
}

/** ISBN으로 찾아 채우는 책 정보 */
export type BookFacts = Required<Pick<Book, 'isbn' | 'title' | 'author' | 'originalPrice' | 'year' | 'description'>>;

/** 학생이 적어 둔 찾는 책 */
export interface Wish {
  q: string;
  at: number;
}

export type OfferStatus =
  | 'waiting' // 동아리 검토 전
  | 'accepted' // 가져와 달라고 답한 상태
  | 'received' // 책을 받은 상태
  | 'listed' // 책방에 올린 상태
  | 'declined'
  | 'cancelled';

/** 학생이 책을 팔거나 기부하겠다고 보낸 신청 */
export interface Offer {
  id: string;
  userEmail: string;
  studentId: string;
  userName: string;
  kind: '판매' | '기부';
  title: string;
  author: string;
  subject: string;
  condition: string;
  /** 학생이 받고 싶은 금액. 기부면 0 */
  price: number;
  /** 동아리가 주기로 한 금액 */
  agreedPrice?: number;
  /** 책을 받고 돈을 준 때. 정산에서 달마다 찾는다. */
  receivedAtMs?: number;
  receivedMonth?: string;
  status: OfferStatus;
  reply: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ShopSettings {
  bankName: string;
  accountNumber: string;
  accountHolder: string;
  pickupPlace: string;
  pickupTime: string;
  closedDates: string[];
  /** 꺼 두면 새 주문을 받지 않는다. */
  transferEnabled: boolean;
}

/** 전자상거래법에 따라 화면 아래에 공개하는 판매자 정보 */
export interface BusinessInfo {
  name: string;
  representative: string;
  bizNumber: string;
  mailOrderNumber: string;
  address: string;
  phone: string;
  email: string;
  privacyOfficer: string;
}

export interface UserProfile {
  email: string;
  displayName: string;
  gradeClass: string;
  studentId: string;
  cart: string[];
  likedArticles: string[];
  agreedAt: string;
}

export interface Restriction {
  email: string;
  strikes: number;
  blockedUntilMs: number;
  reason: string;
  updatedAtMs: number;
}

export interface PublicConfig {
  firebase: Record<string, string> | null;
  schoolDomain: string;
  emulator?: { auth: string; firestoreHost: string; firestorePort: number };
}
