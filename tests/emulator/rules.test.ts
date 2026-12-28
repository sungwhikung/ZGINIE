import { readFileSync } from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { ADMIN, OTHER, PROJECT, STUDENT } from './harness.ts';

let envt: RulesTestEnvironment;
const as = (email: string | null, extra = {}) =>
  (email ? envt.authenticatedContext(email, { email, email_verified: true, ...extra }) : envt.unauthenticatedContext()).firestore();

beforeAll(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':');
  envt = await initializeTestEnvironment({
    projectId: `${PROJECT}-rules`,
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: host!, port: Number(port) },
  });
});
afterAll(() => envt.cleanup());

const profile = { email: STUDENT, displayName: '홍길동', gradeClass: '2학년 3반', studentId: '20315', cart: [], agreedAt: 'x' };
const inquiry = {
  id: 'q', userEmail: STUDENT, userName: '홍길동', category: '기타 문의', title: 't', content: 'c',
  status: '답변 대기', reply: '', createdAt: 'x', createdAtMs: 1,
};

beforeEach(async () => {
  await envt.clearFirestore();
  await envt.withSecurityRulesDisabled(async (c) => {
    const d = c.firestore();
    await Promise.all([
      setDoc(doc(d, 'system/access'), { admins: [ADMIN] }),
      setDoc(doc(d, 'settings/main'), { accountNumber: '1' }),
      setDoc(doc(d, 'settings/business'), { name: 'x' }),
      setDoc(doc(d, 'books/free'), { title: 'a', price: 1, status: '판매중' }),
      setDoc(doc(d, 'books/held'), { title: 'b', price: 1, status: '예약중', orderId: 'o1' }),
      setDoc(doc(d, 'books/sold'), { title: 'c', price: 1, status: '판매 완료', orderId: 'o1' }),
      setDoc(doc(d, 'orders/o1'), { buyerEmail: STUDENT, status: 'paid', total: 1 }),
      setDoc(doc(d, 'articles/x'), { headline: 'h', likes: 1 }),
      setDoc(doc(d, `users/${STUDENT}`), { ...profile, likedArticles: ['x'] }),
      setDoc(doc(d, `restrictions/${STUDENT}`), { strikes: 1 }),
      setDoc(doc(d, 'inquiries/q1'), inquiry),
    ]);
  });
});

describe('보안 규칙', () => {
  it('로그인하지 않아도 책은 보이지만 계좌와 주문은 안 보인다', async () => {
    const d = as(null);
    await assertSucceeds(getDocs(collection(d, 'books')));
    await assertSucceeds(getDoc(doc(d, 'settings/business')));
    await assertFails(getDoc(doc(d, 'settings/main')));
    await assertFails(getDoc(doc(d, 'orders/o1')));
    await assertFails(getDoc(doc(d, 'system/access')));
  });

  it('학교 밖 계정과 미인증 계정은 로그인해도 막힌다', async () => {
    await assertFails(getDoc(doc(as('x@gmail.com'), 'settings/main')));
    await assertFails(getDoc(doc(as('x@pess.cnehs.kr.evil.com'), 'settings/main')));
    await assertFails(getDoc(doc(as(STUDENT, { email_verified: false }), 'settings/main')));
  });

  it('주문은 본인과 관리자만 읽고, 아무도 직접 쓰지 못한다', async () => {
    await assertSucceeds(getDocs(query(collection(as(STUDENT), 'orders'), where('buyerEmail', '==', STUDENT))));
    await assertFails(getDoc(doc(as(OTHER), 'orders/o1')));
    await assertFails(getDocs(collection(as(STUDENT), 'orders')));
    await assertSucceeds(getDocs(collection(as(ADMIN), 'orders')));
    for (const who of [STUDENT, ADMIN]) {
      await assertFails(updateDoc(doc(as(who), 'orders/o1'), { status: 'refunded' }));
      await assertFails(setDoc(doc(as(who), 'orders/new'), { buyerEmail: who, status: 'paid' }));
    }
  });

  it('학생은 책을 못 고치고, 관리자도 주문이 잡은 책의 상태는 못 바꾼다', async () => {
    await assertFails(updateDoc(doc(as(STUDENT), 'books/free'), { price: 0 }));
    const d = as(ADMIN);
    await assertSucceeds(updateDoc(doc(d, 'books/free'), { status: '판매 완료' }));
    await assertSucceeds(updateDoc(doc(d, 'books/held'), { title: '오타 수정' }));
    await assertFails(updateDoc(doc(d, 'books/held'), { status: '판매중' }));
    await assertFails(updateDoc(doc(d, 'books/sold'), { status: '판매중' }));
    await assertFails(updateDoc(doc(d, 'books/held'), { orderId: '' }));
    await assertFails(deleteDoc(doc(d, 'books/held')));
    await assertSucceeds(deleteDoc(doc(d, 'books/sold')));
  });

  it('내 정보만 고치고, 공감 기록과 이용 제한은 못 고친다', async () => {
    const d = as(STUDENT);
    await assertSucceeds(updateDoc(doc(d, `users/${STUDENT}`), { cart: ['free'] }));
    await assertFails(updateDoc(doc(d, `users/${STUDENT}`), { likedArticles: [] }));
    await assertFails(updateDoc(doc(d, `users/${STUDENT}`), { role: 'admin' }));
    await assertFails(getDoc(doc(d, `users/${OTHER}`)));
    await assertSucceeds(setDoc(doc(as(OTHER), `users/${OTHER}`), { ...profile, email: OTHER }));
    await assertSucceeds(getDoc(doc(d, `restrictions/${STUDENT}`)));
    await assertFails(deleteDoc(doc(d, `restrictions/${STUDENT}`)));
  });

  it('문의는 본인 이름으로만 쓰고 답변은 관리자만 단다', async () => {
    await assertSucceeds(setDoc(doc(as(STUDENT), 'inquiries/q'), inquiry));
    await assertFails(setDoc(doc(as(OTHER), 'inquiries/q2'), inquiry));
    await assertFails(getDoc(doc(as(OTHER), 'inquiries/q1')));
    await assertFails(updateDoc(doc(as(STUDENT), 'inquiries/q1'), { reply: '가짜 답변' }));
    await assertSucceeds(updateDoc(doc(as(ADMIN), 'inquiries/q1'), { reply: '답변', status: '답변 완료' }));
  });

  it('기사 공감 수는 관리자도 직접 못 바꾼다', async () => {
    await assertFails(updateDoc(doc(as(STUDENT), 'articles/x'), { likes: 999 }));
    await assertFails(updateDoc(doc(as(ADMIN), 'articles/x'), { likes: 999 }));
    await assertSucceeds(updateDoc(doc(as(ADMIN), 'articles/x'), { headline: '수정' }));
  });
});
