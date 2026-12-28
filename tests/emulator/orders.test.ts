import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, firstPickupDay, todayKst } from '../../shared/policy.ts';
import { sweep } from '../../worker/orders.ts';
import { ADMIN, OTHER, STUDENT, call, clear, db, env, read, toss, write } from './harness.ts';

const cardDay = firstPickupDay('card', [], Date.now());
const bankDay = firstPickupDay('transfer', [], Date.now());
const buyer = { studentId: '20315', buyerName: '홍길동' };

beforeEach(async () => {
  await clear();
  toss.reset();
  await Promise.all([
    write('settings/main', { bankName: '농협', accountNumber: '301-1', accountHolder: 'GINIE' }),
    write(`users/${STUDENT}`, { email: STUDENT, agreedAt: '2026.03.02' }),
    write(`users/${OTHER}`, { email: OTHER, agreedAt: '2026.03.02' }),
    ...['a', 'b', 'c'].map((id, i) => write(`books/${id}`, { title: `책 ${id}`, price: 5000 + i * 1000, status: '판매중' })),
  ]);
});

const orderCard = (bookIds = ['a', 'b'], email = STUDENT) =>
  call('orders', { bookIds, method: 'card', pickupDate: cardDay, ...buyer }, email);
const orderBank = (bookIds = ['a'], email = STUDENT) =>
  call('orders', { bookIds, method: 'transfer', pickupDate: bankDay, ...buyer }, email);

async function startCard(paymentKey = 'pk_1') {
  const { order } = (await orderCard()).body;
  const prep = (await call('payments/prepare', { orderId: order.id })).body;
  return { id: order.id as string, params: { orderId: prep.tossOrderId, amount: prep.amount, paymentKey } };
}
async function paidCard() {
  const p = await startCard();
  expect((await call('payments/confirm', p.params)).body).toMatchObject({ status: 'paid' });
  return p.id;
}
const status = async (id: string) => (await read(`orders/${id}`))?.status;
const book = async (id: string) => (await read(`books/${id}`))?.status;
/** 저장된 시각을 과거로 돌려 시간이 흐른 상황을 만든다. */
const age = (id: string, patch: Record<string, number>) => write(`orders/${id}`, patch);
const cron = () => sweep({ env, db, now: Date.now() }, { deposits: true });

describe('주문 만들기', () => {
  it('금액은 서버의 책 가격으로 계산하고 책을 예약한다', async () => {
    const res = await call('orders', { bookIds: ['a', 'b'], method: 'card', pickupDate: cardDay, total: 1, price: 1, ...buyer });
    expect(res.body.order).toMatchObject({ total: 11000, status: 'pending_payment', buyerEmail: STUDENT });
    expect([await book('a'), await book('b')]).toEqual(['예약중', '예약중']);
  });

  it('두 사람이 동시에 같은 책을 사면 한 명만 성공한다', async () => {
    const results = await Promise.all([orderCard(['a'], STUDENT), orderCard(['a'], OTHER)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('한 권이라도 팔렸으면 다른 책도 예약하지 않는다', async () => {
    await orderCard(['b'], OTHER);
    expect((await orderCard(['a', 'b'])).body.error.code).toBe('sold_out');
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
    expect((await orderCard()).body.error.code).toBe('terms_required');
    await write(`users/${STUDENT}`, { agreedAt: 'x' });
    await write(`restrictions/${STUDENT}`, { blockedUntilMs: Date.now() + 1e6 });
    expect((await orderCard()).body.error.code).toBe('restricted');
    const res = await call('orders', { bookIds: ['a'], method: 'card', pickupDate: '2026-01-04', ...buyer }, OTHER);
    expect(res.body.error.code).toBe('bad_pickup');
  });

  it('결제하지 않고 책을 계속 잡아 둘 수 없다', async () => {
    await Promise.all(Array.from({ length: 9 }, (_, i) => write(`books/z${i}`, { title: `z${i}`, price: 1000, status: '판매중' })));
    expect((await orderCard(Array.from({ length: 8 }, (_, i) => `z${i}`))).status).toBe(200);
    expect((await orderCard(['z8'])).body.error.code).toBe('too_many_unpaid');
  });
});

describe('온라인 결제', () => {
  it('승인되면 결제 완료, 책은 판매 완료', async () => {
    const id = await paidCard();
    expect(await read(`orders/${id}`)).toMatchObject({ status: 'paid', paymentKey: 'pk_1', payLabel: '카드' });
    expect(await book('a')).toBe('판매 완료');
  });

  it('결제 완료 주소를 새로고침해도 다시 승인하지 않는다', async () => {
    const p = await startCard();
    await call('payments/confirm', p.params);
    expect((await call('payments/confirm', p.params)).body.status).toBe('paid');
    expect(toss.confirms).toBe(1);
  });

  it('금액을 바꾸면 토스를 부르지 않고 거절한다', async () => {
    const p = await startCard();
    expect((await call('payments/confirm', { ...p.params, amount: 100 })).body.error.code).toBe('amount_mismatch');
    expect(toss.confirms).toBe(0);
  });

  it('남의 주문은 결제하거나 취소할 수 없다', async () => {
    const p = await startCard();
    expect((await call('payments/confirm', p.params, OTHER)).status).toBe(404);
    expect((await call(`orders/${p.id}/cancel`, {}, OTHER)).status).toBe(404);
  });

  it('카드가 거절되면 예약은 남고 다시 결제할 수 있다', async () => {
    const p = await startCard();
    toss.confirmMode = 'reject';
    const res = await call('payments/confirm', p.params);
    expect(res.body.error).toMatchObject({ code: 'payment_failed', message: expect.stringContaining('한도초과') });
    expect(await status(p.id)).toBe('pending_payment');
    toss.confirmMode = 'ok';
    const again = (await call('payments/prepare', { orderId: p.id })).body;
    expect(again.tossOrderId).not.toBe(p.params.orderId);
    const ok = await call('payments/confirm', { orderId: again.tossOrderId, amount: again.amount, paymentKey: 'pk_2' });
    expect(ok.body.status).toBe('paid');
  });

  it('응답이 끊겨도 결제됐으면 결제 완료로 처리한다', async () => {
    const p = await startCard();
    toss.confirmMode = 'timeout_done';
    expect((await call('payments/confirm', p.params)).body.status).toBe('paid');
  });

  it('토스가 완전히 응답하지 않으면 보류했다가 자동으로 정리한다', async () => {
    const p = await startCard();
    toss.confirmMode = 'timeout_done';
    toss.lookupDown = true;
    expect((await call('payments/confirm', p.params)).body.status).toBe('confirming');
    toss.lookupDown = false;
    await age(p.id, { updatedAtMs: Date.now() - 5 * 60_000 });
    await cron();
    expect(await status(p.id)).toBe('paid');
  });

  it('보류된 결제가 실제로는 안 됐으면 책을 푼다', async () => {
    const p = await startCard();
    toss.confirmMode = 'timeout_unknown';
    toss.lookupDown = true;
    await call('payments/confirm', p.params);
    toss.lookupDown = false;
    await age(p.id, { updatedAtMs: 1, expiresAtMs: 1 });
    await cron();
    expect([await status(p.id), await book('a')]).toEqual(['cancelled', '판매중']);
  });

  it('가상계좌는 받지 않고 바로 취소한다', async () => {
    const p = await startCard();
    toss.confirmMode = 'virtual_account';
    expect((await call('payments/confirm', p.params)).status).toBe(402);
    expect([toss.cancels, await status(p.id)]).toEqual([1, 'pending_payment']);
  });

  it('15분이 지나면 책을 풀고, 그 뒤에는 결제를 승인하지 않는다', async () => {
    const p = await startCard();
    await age(p.id, { expiresAtMs: 1 });
    await cron();
    expect([await status(p.id), await book('a')]).toEqual(['cancelled', '판매중']);
    expect((await call('payments/confirm', p.params)).status).toBe(409);
    expect(toss.confirms).toBe(0);
  });
});

describe('환불', () => {
  it('학생이 취소하면 토스에서 환불하고 책을 다시 판다', async () => {
    const id = await paidCard();
    expect((await call(`orders/${id}/cancel`, {})).status).toBe(200);
    expect([toss.cancels, await status(id), await book('a')]).toEqual([1, 'refunded', '판매중']);
  });

  it('동시에 여러 번 눌러도 환불은 한 번', async () => {
    const id = await paidCard();
    await Promise.all([1, 2, 3].map(() => call(`orders/${id}/cancel`, {})));
    expect([toss.cancels, await status(id)]).toEqual([1, 'refunded']);
  });

  it('토스가 거절하면 결제 완료 상태로 되돌린다', async () => {
    const id = await paidCard();
    toss.cancelMode = 'reject';
    expect((await call(`orders/${id}/cancel`, {})).body.error.code).toBe('refund_failed');
    expect([await status(id), await book('a')]).toEqual(['paid', '판매 완료']);
  });

  it('환불 응답이 끊기면 보류했다가 자동으로 정리한다', async () => {
    const id = await paidCard();
    toss.cancelMode = 'timeout_done';
    expect((await call(`orders/${id}/cancel`, {})).status).toBe(200);
    expect(await status(id)).toBe('refunding');
    toss.cancelMode = 'ok';
    toss.lookupDown = false;
    await age(id, { updatedAtMs: 1 });
    await cron();
    expect([await status(id), await book('a')]).toEqual(['refunded', '판매중']);
  });

  it('수령일부터는 학생이 직접 환불할 수 없고, 관리자는 할 수 있다', async () => {
    const id = await paidCard();
    await write(`orders/${id}`, { pickupDate: todayKst(Date.now()) });
    expect((await call(`orders/${id}/cancel`, {})).body.error.code).toBe('too_late');
    await call(`orders/${id}/admin`, { action: 'picked_up' }, ADMIN);
    expect((await call(`orders/${id}/admin`, { action: 'refund' }, ADMIN)).status).toBe(200);
    // 이미 학생이 받아 간 책은 자동으로 다시 팔지 않는다.
    expect([await status(id), await book('a')]).toEqual(['refunded', '판매 완료']);
  });
});

describe('웹훅', () => {
  const hook = (orderId: string, paymentKey: string) =>
    call('webhooks/toss', { eventType: 'PAYMENT_STATUS_CHANGED', data: { orderId, paymentKey, status: 'CANCELED' } }, null);

  it('본문이 아니라 토스 조회 결과를 믿는다', async () => {
    const id = await paidCard();
    await hook(`${id}_1`, 'pk_1');
    expect(await status(id)).toBe('paid');
    toss.payments.get('pk_1')!.status = 'CANCELED';
    await hook(`${id}_1`, 'pk_1');
    expect([await status(id), await book('a')]).toEqual(['refunded', '판매중']);
  });

  it('없는 주문이나 이상한 본문에도 200', async () => {
    expect((await hook('GN000000-XXXXXXXX_1', 'nope')).status).toBe(200);
    expect((await hook('../settings/main', 'x')).status).toBe(200);
    expect((await call('webhooks/toss', { data: null }, null)).status).toBe(200);
  });
});

describe('계좌입금', () => {
  it('관리자가 입금을 확인하고 수령 처리한다', async () => {
    const { order } = (await orderBank()).body;
    expect((await call(`orders/${order.id}/admin`, { action: 'confirm_deposit' })).status).toBe(403);
    await call(`orders/${order.id}/admin`, { action: 'confirm_deposit' }, ADMIN);
    expect([await status(order.id), await book('a')]).toEqual(['paid', '판매 완료']);
    await call(`orders/${order.id}/admin`, { action: 'picked_up' }, ADMIN);
    expect(await read('books/a')).toMatchObject({ status: '판매 완료', orderId: '' });
  });

  it('마감이 지나면 풀리지만, 입금했다고 알린 주문은 관리자가 볼 때까지 남는다', async () => {
    const one = (await orderBank(['a'])).body.order;
    const two = (await orderBank(['b'])).body.order;
    await call(`orders/${two.id}/deposit`, {});
    await Promise.all([one, two].map((o) => age(o.id, { expiresAtMs: 1 })));
    await cron();
    expect([await status(one.id), await status(two.id)]).toEqual(['cancelled', 'awaiting_deposit']);
    expect([await book('a'), await book('b')]).toEqual(['판매중', '예약중']);
    expect(await read(`restrictions/${STUDENT}`)).toBeNull();
  });

  it('입금한 뒤 취소하면 환불 계좌를 받고, 환불이 끝나면 지운다', async () => {
    const { order } = (await orderBank()).body;
    await call(`orders/${order.id}/admin`, { action: 'confirm_deposit' }, ADMIN);
    expect((await call(`orders/${order.id}/cancel`, {})).status).toBe(400);
    await call(`orders/${order.id}/cancel`, { refundAccount: '농협 123 홍길동' });
    expect(await read(`orders/${order.id}`)).toMatchObject({ status: 'refund_requested', refundAccount: '농협 123 홍길동' });
    await call(`orders/${order.id}/admin`, { action: 'refund' }, ADMIN);
    const done = await read(`orders/${order.id}`);
    expect(done?.status).toBe('refunded');
    expect(done).not.toHaveProperty('refundAccount');
    expect(await book('a')).toBe('판매중');
  });

  it('미입금 취소는 14일 제한, 관리자가 풀 수 있다', async () => {
    const { order } = (await orderBank()).body;
    await call(`orders/${order.id}/admin`, { action: 'cancel_unpaid' }, ADMIN);
    expect(await read(`restrictions/${STUDENT}`)).toMatchObject({ strikes: 1 });
    expect((await orderCard()).body.error.code).toBe('restricted');
    expect((await call(`restrictions/${STUDENT}/clear`, {})).status).toBe(403);
    await call(`restrictions/${STUDENT}/clear`, {}, ADMIN);
    expect((await orderCard()).status).toBe(200);
  });

  it('미수령은 한 번만 기록되고 수령일을 다시 잡을 수 있다', async () => {
    const { order } = (await orderBank()).body;
    await call(`orders/${order.id}/admin`, { action: 'confirm_deposit' }, ADMIN);
    await call(`orders/${order.id}/admin`, { action: 'no_show' }, ADMIN);
    expect((await call(`orders/${order.id}/admin`, { action: 'no_show' }, ADMIN)).status).toBe(409);
    const next = addDays(todayKst(Date.now()), 7);
    await call(`orders/${order.id}/admin`, { action: 'reschedule', pickupDate: next }, ADMIN);
    expect(await read(`orders/${order.id}`)).toMatchObject({ pickupDate: next, noShow: false, status: 'paid' });
  });

  it('이전 버전 주문도 처리한다', async () => {
    await write('books/old', { title: '옛 책', price: 3000, status: '예약중', orderId: 'GN-123456-ABC' });
    await write('orders/GN-123456-ABC', {
      bookId: 'old', bookTitle: '옛 책', price: 3000, buyerEmail: STUDENT, status: '입금 대기(예약중)', pickupDate: bankDay,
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
    await orderBank();
    expect((await call('me/delete', {})).body.error.code).toBe('has_orders');
  });

  it('설정 응답에 비밀값이 섞이지 않는다', async () => {
    const worker = (await import('../../worker/index.ts')).default;
    const body = await (await worker.fetch(new Request('https://ginie.test/api/config'), env)).text();
    expect(body).not.toContain('gsk');
    expect(body).not.toContain(ADMIN);
  });
});
