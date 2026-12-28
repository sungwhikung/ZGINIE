import { describe, expect, it } from 'vitest';
import {
  canSelfRefund,
  depositDeadline,
  depositExpiresAt,
  firstPickupDay,
  isPickupDay,
  normalizeOrder,
  orderName,
  penaltyUntil,
  todayKst,
} from '../../shared/policy.ts';

const kst = (s: string) => Date.parse(`${s}+09:00`);

describe('날짜는 한국 시간으로 계산한다', () => {
  it('UTC로는 전날이어도 한국 날짜를 쓴다', () => {
    expect(todayKst(Date.parse('2026-03-02T15:00:00Z'))).toBe('2026-03-03');
    expect(todayKst(Date.parse('2026-03-02T14:59:59Z'))).toBe('2026-03-02');
  });

  it('카드는 다음 날부터, 계좌입금은 4일 뒤부터 수령할 수 있다', () => {
    const now = kst('2026-03-02T10:00:00'); // 월요일
    expect(isPickupDay('2026-03-02', 'card', [], now)).toBe(false);
    expect(isPickupDay('2026-03-03', 'card', [], now)).toBe(true);
    expect(isPickupDay('2026-03-05', 'transfer', [], now)).toBe(false);
    expect(isPickupDay('2026-03-06', 'transfer', [], now)).toBe(true);
  });

  it('주말과 쉬는 날은 건너뛴다', () => {
    const now = kst('2026-03-06T10:00:00'); // 금요일
    expect(isPickupDay('2026-03-07', 'card', [], now)).toBe(false);
    expect(firstPickupDay('card', [], now)).toBe('2026-03-09');
    expect(firstPickupDay('card', ['2026-03-09'], now)).toBe('2026-03-10');
  });

  it('없는 날짜와 너무 먼 날짜는 거절한다', () => {
    const now = kst('2026-02-20T10:00:00');
    expect(isPickupDay('2026-02-30', 'card', [], now)).toBe(false);
    expect(isPickupDay('2026-09-01', 'card', [], now)).toBe(false);
  });

  it('입금은 마감일이 끝날 때까지 받는다', () => {
    expect(depositDeadline('2026-03-06')).toBe('2026-03-03');
    expect(depositExpiresAt('2026-03-06')).toBe(kst('2026-03-04T00:00:00'));
  });

  it('직접 환불은 수령일 전날까지', () => {
    expect(canSelfRefund('2026-03-06', kst('2026-03-05T23:59:59'))).toBe(true);
    expect(canSelfRefund('2026-03-06', kst('2026-03-06T00:00:00'))).toBe(false);
  });
});

describe('이용 제한', () => {
  it('첫 번째는 14일, 두 번째부터 학기 말까지', () => {
    const now = kst('2026-04-01T12:00:00');
    expect(penaltyUntil(1, now)).toBe(kst('2026-04-15T12:00:00'));
    expect(penaltyUntil(2, now)).toBe(kst('2026-09-01T00:00:00'));
    expect(penaltyUntil(2, kst('2026-11-01T12:00:00'))).toBe(kst('2027-03-01T00:00:00'));
    expect(penaltyUntil(3, kst('2027-01-10T12:00:00'))).toBe(kst('2027-03-01T00:00:00'));
  });
});

describe('주문', () => {
  it('이전 버전 주문을 새 형식으로 읽는다', () => {
    const o = normalizeOrder('GN-123456-ABC', {
      bookId: 'bk-1',
      bookTitle: '수학의 정석',
      price: 9000,
      buyerEmail: 'a@pess.cnehs.kr',
      depositor: '홍길동',
      status: '입금 대기(예약중)',
      pickupDate: '2026-03-06',
    });
    expect(o).toMatchObject({ status: 'awaiting_deposit', total: 9000, bookIds: ['bk-1'], buyerName: '홍길동', legacy: true });
  });

  it('주문 이름은 100자를 넘지 않는다', () => {
    expect(orderName([{ title: '가'.repeat(200) }, { title: 'b' }]).length).toBeLessThanOrEqual(100);
    expect(orderName([{ title: '개념원리' }, { title: 'b' }, { title: 'c' }])).toBe('개념원리 외 2권');
  });
});
