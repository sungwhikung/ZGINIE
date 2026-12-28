import { describe, expect, it } from 'vitest';
import {
  canSelfRefund,
  depositDeadline,
  depositExpiresAt,
  firstPickupDay,
  isPickupDay,
  normalizeOrder,
  penaltyUntil,
  todayKst,
} from '../../shared/policy.ts';

const kst = (s: string) => Date.parse(`${s}+09:00`);

describe('날짜는 한국 시간으로 계산한다', () => {
  it('UTC로는 전날이어도 한국 날짜를 쓴다', () => {
    expect(todayKst(Date.parse('2026-03-02T15:00:00Z'))).toBe('2026-03-03');
    expect(todayKst(Date.parse('2026-03-02T14:59:59Z'))).toBe('2026-03-02');
  });

  it('4일 뒤부터 수령할 수 있다', () => {
    const now = kst('2026-03-02T10:00:00'); // 월요일
    expect(isPickupDay('2026-03-05', [], now)).toBe(false);
    expect(isPickupDay('2026-03-06', [], now)).toBe(true);
  });

  it('주말과 쉬는 날은 건너뛴다', () => {
    const now = kst('2026-03-03T10:00:00'); // 화요일, 4일 뒤는 토요일
    expect(isPickupDay('2026-03-07', [], now)).toBe(false);
    expect(firstPickupDay([], now)).toBe('2026-03-09');
    expect(firstPickupDay(['2026-03-09'], now)).toBe('2026-03-10');
  });

  it('없는 날짜와 너무 먼 날짜는 거절한다', () => {
    const now = kst('2026-02-20T10:00:00');
    expect(isPickupDay('2026-02-30', [], now)).toBe(false);
    expect(isPickupDay('2026-09-01', [], now)).toBe(false);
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
});
