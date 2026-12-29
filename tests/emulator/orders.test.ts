import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, firstPickupDay, todayKst, weekday } from '../../shared/policy.ts';
import { sweep } from '../../worker/orders.ts';
import { ADMIN, OTHER, STUDENT, call, clear, db, env, read, write } from './harness.ts';

const pickupDay = firstPickupDay([], Date.now());
const buyer = { studentId: '20315', buyerName: '홍길동' };

beforeEach(async () => {
  await clear();
  await Promise.all([
    write('settings/main', { bankName: '농협', accountNumber: '301-1', accountHolder: 'GINIE' }),
    write(`users/${STUDENT}`, { email: STUDENT, agreedAt: '2026.03.02' }),
    write(`users/${OTHER}`, { email: OTHER, agreedAt: '2026.03.02' }),
    ...['a', 'b', 'c'].map((id, i) => write(`books/${id}`, { title: `책 ${id}`, price: 5000 + i * 1000, status: '판매중' })),
  ]);
});

const order = (bookIds = ['a'], email = STUDENT) => call('orders', { bookIds, pickupDate: pickupDay, ...buyer }, email);
const status = async (id: string) => (await read(`orders/${id}`))?.status;
const book = async (id: string) => (await read(`books/${id}`))?.status;
/** 저장된 시각을 과거로 돌려 시간이 흐른 상황을 만든다. */
const age = (id: string, patch: Record<string, number>) => write(`orders/${id}`, patch);
const cron = () => sweep({ db, now: Date.now(), touched: new Set() });

describe('주문 만들기', () => {
  it('금액은 서버의 책 가격으로 계산하고 책을 예약한다', async () => {
    const res = await call('orders', { bookIds: ['a', 'b'], pickupDate: pickupDay, total: 1, price: 1, ...buyer });
    expect(res.body.order).toMatchObject({ total: 11000, status: 'awaiting_deposit', buyerEmail: STUDENT });
    expect([await book('a'), await book('b')]).toEqual(['예약중', '예약중']);
  });

  it('두 사람이 동시에 같은 책을 사면 한 명만 성공한다', async () => {
    const results = await Promise.all([order(['a'], STUDENT), order(['a'], OTHER)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('한 권이라도 팔렸으면 다른 책도 예약하지 않는다', async () => {
    await order(['b'], OTHER);
    expect((await order(['a', 'b'])).body.error.code).toBe('sold_out');
    expect(await book('a')).toBe('판매중');
  });

  it.each([
    ['로그인 안 함', null, {}, 401],
    ['학교 밖 계정', 'x@gmail.com', {}, 403],
    ['비슷한 도메인', 'x@evil-pess.cnehs.kr.com', {}, 403],
    ['이메일 미인증', STUDENT, { email_verified: false }, 403],
    ['다른 프로젝트 토큰', STUDENT, { aud: 'other' }, 401],
    ['만료된 토큰', STUDENT, { exp: 1 }, 401],
  ])('%s → 거절', async (_n, email, claims, code) => {
    expect((await call('orders', {}, email, claims)).status).toBe(code);
  });

  it('약관 미동의, 이용 제한, 주말 수령을 막는다', async () => {
    await write(`users/${STUDENT}`, { agreedAt: '' });
    expect((await order()).body.error.code).toBe('terms_required');
    await write(`users/${STUDENT}`, { agreedAt: 'x' });
    await write(`restrictions/${STUDENT}`, { blockedUntilMs: Date.now() + 1e6 });
    expect((await order()).body.error.code).toBe('restricted');
    const res = await call('orders', { bookIds: ['a'], pickupDate: '2026-01-04', ...buyer }, OTHER);
    expect(res.body.error.code).toBe('bad_pickup');
  });

  it('입금하지 않고 책을 계속 잡아 둘 수 없다', async () => {
    await Promise.all(Array.from({ length: 9 }, (_, i) => write(`books/z${i}`, { title: `z${i}`, price: 1000, status: '판매중' })));
    expect((await order(Array.from({ length: 8 }, (_, i) => `z${i}`))).status).toBe(200);
    expect((await order(['z8'])).body.error.code).toBe('too_many_unpaid');
  });
});

describe('입금과 환불', () => {
  it('남의 주문은 건드릴 수 없다', async () => {
    const { order: o } = (await order()).body;
    expect((await call(`orders/${o.id}/cancel`, {}, OTHER)).status).toBe(404);
    expect((await call(`orders/${o.id}/deposit`, {}, OTHER)).status).toBe(404);
  });

  it('입금 전에는 계좌를 적지 않고 바로 취소한다', async () => {
    const { order: o } = (await order()).body;
    expect((await call(`orders/${o.id}/cancel`, {})).status).toBe(200);
    expect([await status(o.id), await book('a')]).toEqual(['cancelled', '판매중']);
  });

  it('수령일부터는 학생이 직접 환불할 수 없고, 받아 간 책은 환불해도 다시 팔지 않는다', async () => {
    const { order: o } = (await order()).body;
    await call(`orders/${o.id}/admin`, { action: 'confirm_deposit' }, ADMIN);
    await write(`orders/${o.id}`, { pickupDate: todayKst(Date.now()) });
    expect((await call(`orders/${o.id}/cancel`, { refundAccount: '농협 1' })).body.error.code).toBe('too_late');
    await call(`orders/${o.id}/admin`, { action: 'picked_up' }, ADMIN);
    expect((await call(`orders/${o.id}/admin`, { action: 'refund' }, ADMIN)).status).toBe(200);
    expect([await status(o.id), await book('a')]).toEqual(['refunded', '판매 완료']);
  });

  it('주문 받기를 끄거나 계좌가 없으면 주문할 수 없다', async () => {
    await write('settings/main', { transferEnabled: false });
    expect((await order()).body.error.code).toBe('closed');
    await write('settings/main', { transferEnabled: true, accountNumber: '' });
    expect((await order()).body.error.code).toBe('closed');
  });

  it('온라인 결제를 시험하던 때의 주문이 남아 있어도 책을 푼다', async () => {
    const { order: o } = (await order()).body;
    await write(`orders/${o.id}`, { status: 'pending_payment', method: 'card', expiresAtMs: 1 });
    await cron();
    expect([await status(o.id), await book('a')]).toEqual(['cancelled', '판매중']);
  });

  it('관리자가 입금을 확인하고 수령 처리한다', async () => {
    const { order: o } = (await order()).body;
    expect((await call(`orders/${o.id}/admin`, { action: 'confirm_deposit' })).status).toBe(403);
    await call(`orders/${o.id}/admin`, { action: 'confirm_deposit' }, ADMIN);
    expect([await status(o.id), await book('a')]).toEqual(['paid', '판매 완료']);
    await call(`orders/${o.id}/admin`, { action: 'picked_up' }, ADMIN);
    expect(await read('books/a')).toMatchObject({ status: '판매 완료', orderId: '' });
  });

  it('마감이 지나면 풀리지만, 입금했다고 알린 주문은 관리자가 볼 때까지 남는다', async () => {
    const one = (await order(['a'])).body.order;
    const two = (await order(['b'])).body.order;
    await call(`orders/${two.id}/deposit`, {});
    await Promise.all([one, two].map((o) => age(o.id, { expiresAtMs: 1 })));
    await cron();
    expect([await status(one.id), await status(two.id)]).toEqual(['cancelled', 'awaiting_deposit']);
    expect([await book('a'), await book('b')]).toEqual(['판매중', '예약중']);
    expect(await read(`restrictions/${STUDENT}`)).toBeNull();
  });

  it('입금한 뒤 취소하면 환불 계좌를 받고, 환불이 끝나면 지운다', async () => {
    const { order: o } = (await order()).body;
    await call(`orders/${o.id}/admin`, { action: 'confirm_deposit' }, ADMIN);
    expect((await call(`orders/${o.id}/cancel`, {})).status).toBe(400);
    await call(`orders/${o.id}/cancel`, { refundAccount: '농협 123 홍길동' });
    expect(await read(`orders/${o.id}`)).toMatchObject({ status: 'refund_requested', refundAccount: '농협 123 홍길동' });
    await call(`orders/${o.id}/admin`, { action: 'refund' }, ADMIN);
    const done = await read(`orders/${o.id}`);
    expect(done?.status).toBe('refunded');
    expect(done).not.toHaveProperty('refundAccount');
    expect(await book('a')).toBe('판매중');
  });

  it('미입금 취소는 14일 제한, 관리자가 풀 수 있다', async () => {
    const { order: o } = (await order()).body;
    await call(`orders/${o.id}/admin`, { action: 'cancel_unpaid' }, ADMIN);
    expect(await read(`restrictions/${STUDENT}`)).toMatchObject({ strikes: 1 });
    expect((await order()).body.error.code).toBe('restricted');
    expect((await call(`restrictions/${STUDENT}/clear`, {})).status).toBe(403);
    await call(`restrictions/${STUDENT}/clear`, {}, ADMIN);
    expect((await order()).status).toBe(200);
  });

  it('미수령은 한 번만 기록되고 수령일을 다시 잡을 수 있다', async () => {
    const { order: o } = (await order()).body;
    await call(`orders/${o.id}/admin`, { action: 'confirm_deposit' }, ADMIN);
    await call(`orders/${o.id}/admin`, { action: 'no_show' }, ADMIN);
    expect((await call(`orders/${o.id}/admin`, { action: 'no_show' }, ADMIN)).status).toBe(409);
    const next = addDays(todayKst(Date.now()), 7);
    await call(`orders/${o.id}/admin`, { action: 'reschedule', pickupDate: next }, ADMIN);
    expect(await read(`orders/${o.id}`)).toMatchObject({ pickupDate: next, noShow: false, status: 'paid' });
  });

  it('이전 버전 주문도 처리한다', async () => {
    await write('books/old', { title: '옛 책', price: 3000, status: '예약중', orderId: 'GN-123456-ABC' });
    await write('orders/GN-123456-ABC', {
      bookId: 'old', bookTitle: '옛 책', price: 3000, buyerEmail: STUDENT, status: '입금 대기(예약중)', pickupDate: pickupDay,
    });
    await call('orders/GN-123456-ABC/admin', { action: 'cancel' }, ADMIN);
    expect([await status('GN-123456-ABC'), await book('old')]).toEqual(['cancelled', '판매중']);
  });
});

describe('기타', () => {
  it('공감은 한 사람이 한 번', async () => {
    await write('articles/x', { headline: 'h', likes: 3 });
    expect((await call('articles/x/like', {})).body.liked).toBe(true);
    expect((await read('articles/x'))?.likes).toBe(4);
    expect((await call('articles/x/like', {})).body.liked).toBe(false);
    expect((await read('articles/x'))?.likes).toBe(3);
  });

  it('진행 중인 주문이 있으면 탈퇴할 수 없다', async () => {
    await order();
    expect((await call('me/delete', {})).body.error.code).toBe('has_orders');
  });

  it('설정 응답에 비밀값이 섞이지 않는다', async () => {
    const worker = (await import('../../worker/index.ts')).default;
    const body = await (await worker.fetch(new Request('https://ginie.test/api/config'), env, { waitUntil: () => {} })).text();
    expect(body).not.toContain(ADMIN);
  });
});

describe('잘못 누른 것 되돌리기', () => {
  const admin = (id: string, action: string, email = ADMIN) => call(`orders/${id}/admin`, { action }, email);

  it('입금 확인을 되돌리면 예약으로 돌아가고, 마감이 지났어도 바로 취소되지 않는다', async () => {
    const { id } = (await order()).body.order;
    await admin(id, 'confirm_deposit');
    await age(id, { expiresAtMs: 1 });
    expect((await admin(id, 'undo_deposit')).status).toBe(200);
    expect([await status(id), await book('a')]).toEqual(['awaiting_deposit', '예약중']);
    expect((await read(`orders/${id}`))?.paidAtMs).toBeUndefined();
    await cron();
    expect(await status(id)).toBe('awaiting_deposit');
  });

  it('수령 완료를 되돌리면 환불하거나 다시 건넬 수 있다', async () => {
    const { id } = (await order(['a', 'b'])).body.order;
    await admin(id, 'confirm_deposit');
    await admin(id, 'picked_up');
    expect((await admin(id, 'undo_pickup')).status).toBe(200);
    expect(await status(id)).toBe('paid');
    await admin(id, 'refund');
    expect([await book('a'), await book('b')]).toEqual(['판매중', '판매중']);
  });

  it('그사이 책을 다시 팔고 있으면 되돌리지 않는다', async () => {
    const { id } = (await order()).body.order;
    await admin(id, 'confirm_deposit');
    await admin(id, 'picked_up');
    await write('books/a', { status: '판매중' });
    expect((await admin(id, 'undo_pickup')).status).toBe(409);
    expect([await status(id), await book('a')]).toEqual(['picked_up', '판매중']);
  });

  it('누가 처리했는지 남기고, 관리자만 본다. 실패한 처리는 남지 않는다', async () => {
    const { id } = (await order()).body.order;
    await call(`orders/${id}/deposit`, {});
    await admin(id, 'confirm_deposit');
    await admin(id, 'confirm_deposit'); // 이미 바뀌어서 거절된다
    expect((await call(`orders/${id}/logs`, {})).status).toBe(403);
    expect((await call(`orders/${id}/logs`, {}, ADMIN)).body.logs).toMatchObject([
      { action: 'deposit', by: '학생' },
      { action: 'confirm_deposit', by: ADMIN },
    ]);
    expect(JSON.stringify(await read(`orders/${id}`))).not.toContain(ADMIN);
  });

  it('학생은 되돌릴 수 없다', async () => {
    const { id } = (await order()).body.order;
    await admin(id, 'confirm_deposit');
    expect((await admin(id, 'undo_deposit', STUDENT)).status).toBe(403);
  });
});

describe('학생이 받는 날 바꾸기', () => {
  const tomorrow = addDays(todayKst(Date.now()), 1);
  const move = (id: string, pickupDate: string, email = STUDENT) => call(`orders/${id}/reschedule`, { pickupDate }, email);
  const other = firstPickupDay([pickupDay], Date.now());

  it('입금이 확인된 뒤에는 바꿀 수 있고, 남의 주문은 바꿀 수 없다', async () => {
    const { id } = (await order()).body.order;
    expect((await move(id, other)).body.error.code).toBe('bad_state');
    await call(`orders/${id}/admin`, { action: 'confirm_deposit' }, ADMIN);
    expect((await move(id, other, OTHER)).status).toBe(404);
    expect((await move(id, other)).status).toBe(200);
    expect((await read(`orders/${id}`))?.pickupDate).toBe(other);
  });

  it('쉬는 날, 지난 날, 주말, 수령일 당일에는 바꾸지 못한다', async () => {
    const { id } = (await order()).body.order;
    await call(`orders/${id}/admin`, { action: 'confirm_deposit' }, ADMIN);
    await write('settings/main', { closedDates: [other] });
    let sunday = tomorrow;
    while (weekday(sunday) !== 0) sunday = addDays(sunday, 1);
    for (const day of [other, todayKst(Date.now()), sunday, '2020-01-01', 'x']) expect((await move(id, day)).body.error.code).toBe('bad_pickup');
    await write(`orders/${id}`, { pickupDate: todayKst(Date.now()) });
    expect((await move(id, pickupDay)).body.error.code).toBe('too_late');
  });
});
