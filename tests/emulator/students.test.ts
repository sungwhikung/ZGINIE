import { beforeEach, describe, expect, it } from 'vitest';
import { firstPickupDay, todayKst } from '../../shared/policy.ts';
import { morningSummary } from '../../worker/orders.ts';
import { ADMIN, OTHER, STUDENT, call, clear, db, env, read, sent, write } from './harness.ts';

const PHOTO = 'data:image/webp;base64,AAAA';
const form = { kind: '판매', title: '개념원리', subject: '수학', condition: '깨끗함', price: 5000, photos: [PHOTO] };
const offer = async (patch = {}, email = STUDENT) => (await call('offers', { ...form, ...patch }, email)).body.offer.id as string;
const act = (id: string, body: object, email = ADMIN) => call(`offers/${id}/action`, body, email);

beforeEach(async () => {
  await clear();
  await Promise.all(
    [STUDENT, OTHER].map((email) => write(`users/${email}`, { email, agreedAt: 'x', studentId: '20315', displayName: '홍길동' })),
  );
});

describe('책 팔기·기부', () => {
  it('신청 → 수락 → 받음 → 책방에 올림, 올리면 사진을 지운다', async () => {
    const id = await offer();
    expect(await read(`offers/${id}`)).toMatchObject({ status: 'waiting', userEmail: STUDENT, studentId: '20315' });
    expect((await call(`offers/${id}/photos`, {}, ADMIN)).body.photos).toEqual([PHOTO]);
    await act(id, { action: 'accept', price: 4000, reply: '가져와 주세요' });
    expect((await call('offers/mine', {})).body.offers).toMatchObject([{ status: 'accepted', agreedPrice: 4000 }]);
    expect([(await call('session', {})).body.acceptedOffers, (await call('session', {}, OTHER)).body.acceptedOffers]).toEqual([1, 0]);
    expect((await act(id, { action: 'listed' })).status).toBe(409);
    await act(id, { action: 'receive' });
    await act(id, { action: 'listed' });
    const month = todayKst(Date.now()).slice(0, 7);
    expect((await call('offers/bought', { month }, ADMIN)).body.offers).toMatchObject([{ id, agreedPrice: 4000 }]);
    expect((await call('offers/bought', { month: '2020-01' }, ADMIN)).body.offers).toEqual([]);
    expect((await call('offers/bought', { month })).status).toBe(403);
    expect(await read(`offers/${id}`)).toMatchObject({ status: 'listed' });
    expect(await read(`offerPhotos/${id}`)).toBeNull();
  });

  it('책 받음을 되돌리면 정산에서도 빠진다', async () => {
    const id = await offer();
    await act(id, { action: 'accept', price: 4000, reply: 'x' });
    await act(id, { action: 'receive' });
    expect((await act(id, { action: 'undo_receive' }, STUDENT)).status).toBe(403);
    await act(id, { action: 'undo_receive' });
    expect(await read(`offers/${id}`)).toMatchObject({ status: 'accepted' });
    expect((await call('offers/bought', { month: todayKst(Date.now()).slice(0, 7) }, ADMIN)).body.offers).toEqual([]);
  });

  it('남의 신청은 볼 수도 바꿀 수도 없다', async () => {
    const id = await offer();
    expect((await call(`offers/${id}/photos`, {}, OTHER)).status).toBe(404);
    expect((await act(id, { action: 'cancel' }, OTHER)).status).toBe(404);
    expect((await act(id, { action: 'accept', price: 1000, reply: 'x' }, STUDENT)).status).toBe(403);
    expect((await call('offers/list', {})).status).toBe(403);
    expect((await call('offers/mine', {}, OTHER)).body.offers).toEqual([]);
  });

  it.each([
    ['사진 없음', { photos: [] }, 'no_photo'],
    ['사진이 아닌 것', { photos: ['data:text/html;base64,AAAA'] }, 'bad_photo'],
    ['금액 없음', { price: 0 }, 'bad_price'],
    ['없는 과목', { subject: '체육' }, 'bad_subject'],
  ])('%s → 거절', async (_n, patch, code) => {
    expect((await call('offers', { ...form, ...patch })).body.error.code).toBe(code);
  });

  it('한 번에 다섯 권까지, 취소하면 사진을 지우고 다시 신청할 수 있다', async () => {
    const ids = [];
    for (let i = 0; i < 5; i++) ids.push(await offer({ kind: '기부' }));
    expect((await call('offers', form)).body.error.code).toBe('too_many');
    await act(ids[0]!, { action: 'cancel' }, STUDENT);
    expect(await read(`offerPhotos/${ids[0]}`)).toBeNull();
    expect((await call('offers', form)).status).toBe(200);
  });
});

describe('찾는 책', () => {
  it('적고 지우고, 관리자는 이름 없이 수만 본다', async () => {
    await call('wishes', { q: '수학 정석' });
    await call('wishes', { q: '수학 정석' }, OTHER);
    await call('wishes', { q: '오투' });
    expect((await call('session', {})).body.wishes.map((w: { q: string }) => w.q)).toEqual(['오투', '수학 정석']);
    expect((await call('wishes/popular', {})).status).toBe(403);
    expect((await call('wishes/popular', {}, ADMIN)).body.wishes).toEqual([{ q: '수학 정석', count: 2 }, { q: '오투', count: 1 }]);
    expect((await call('wishes', { q: '오투', remove: true })).body.wishes).toHaveLength(1);
  });
});

describe('문의', () => {
  it('보낸 사람은 서버가 정한다', async () => {
    await call('inquiries', { category: '기타 문의', title: '제목', content: '내용', userEmail: OTHER, reply: '가짜 답변' });
    const [row] = await db.query('inquiries', [['userEmail', 'EQUAL', STUDENT]]);
    expect(row?.data).toMatchObject({ userName: '20315 홍길동', reply: '', status: '답변 대기' });
  });
});

describe('디스코드 알림', () => {
  it('입금, 환불, 신청을 알리되 개인정보는 넣지 않는다', async () => {
    await write('settings/main', { accountNumber: '1' });
    await write('books/a', { title: '가', price: 5000, status: '판매중' });
    const { order } = (await call('orders', { bookIds: ['a'], pickupDate: firstPickupDay([], Date.now()), studentId: '20315', buyerName: '홍길동' })).body;
    await call(`orders/${order.id}/deposit`, {});
    await call(`orders/${order.id}/deposit`, {}); // 여러 번 눌러도 알림은 한 번
    await call(`orders/${order.id}/cancel`, { refundAccount: '농협 123-456' });
    await offer();
    expect(sent.map((s) => s.split(':')[0])).toEqual(['새 예약', '입금했다고 알려 왔습니다', '환불 요청', '새 책 판매 신청']);
    expect(sent.join()).not.toMatch(/홍길동|20315|농협|123-456|@/);
    const summary = await morningSummary({ db, now: Date.now(), touched: new Set() });
    expect(summary).toBe('오늘 할 일: 환불 1건, 책 신청 검토 1건');
    // 입금 확인 전에 돌려준 돈도 정산에는 들어온 돈과 나간 돈으로 모두 남는다.
    await call(`orders/${order.id}/admin`, { action: 'refund' }, ADMIN);
    expect(await read(`orders/${order.id}`)).toMatchObject({ status: 'refunded', paidAtMs: expect.any(Number), closedAtMs: expect.any(Number) });
  });

  it('시험 알림은 관리자만, 주소가 없으면 알려 준다', async () => {
    expect((await call('notify/test', {})).status).toBe(403);
    expect((await call('notify/test', {}, ADMIN)).status).toBe(200);
    const url = env.DISCORD_WEBHOOK_URL;
    env.DISCORD_WEBHOOK_URL = '';
    expect((await call('notify/test', {}, ADMIN)).body.error.code).toBe('no_key');
    env.DISCORD_WEBHOOK_URL = url;
  });
});

describe('ISBN', () => {
  it('책 정보를 채우고, 없는 책과 잘못된 번호를 구분한다', async () => {
    expect((await call('isbn', { isbn: '978-89-00-00000-1' })).status).toBe(403);
    expect((await call('isbn', { isbn: '978-89-00-00000-1' }, ADMIN)).body.book).toMatchObject({
      isbn: '9788900000001', title: '수학의 정석', author: '홍성대 · 성지출판', originalPrice: 18000, year: '2024',
    });
    expect((await call('isbn', { isbn: '9788900000002' }, ADMIN)).body.error.code).toBe('no_book');
    expect((await call('isbn', { isbn: '123' }, ADMIN)).body.error.code).toBe('bad_isbn');
  });
});

describe('탈퇴', () => {
  it('찾는 책과 끝나지 않은 신청을 지우고, 동아리가 받은 책의 기록은 남긴다', async () => {
    const [open, done] = [await offer(), await offer()];
    await act(done, { action: 'accept', price: 1000, reply: 'x' });
    await act(done, { action: 'receive' });
    await call('wishes', { q: '오투' });
    await call('me/delete', {});
    expect(await read(`wishes/${STUDENT}`)).toBeNull();
    expect([await read(`offers/${open}`), await read(`offerPhotos/${open}`)]).toEqual([null, null]);
    expect(await read(`offers/${done}`)).toMatchObject({ status: 'received' });
  });
});
