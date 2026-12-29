import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { toCsv } from '../../shared/csv.ts';
import { calendarUrl, matchesBook, nearDate } from '../../shared/policy.ts';
import { missingRows, parseBackup } from '../../src/lib/backup.ts';
import { rewriteMeta } from '../../worker/preview.ts';

const book = { title: '수학의 정석 수학(상)', author: '홍성대 · 성지출판', subject: '수학', isbn: '9788900000001' };

it.each([
  ['수학 정석', true],
  ['정석 수학상', true],
  ['홍성대', true],
  ['9788900000001', true],
  ['수학 개념', false],
  ['  ', false],
  ['()', false],
])('책 찾기 %s → %s', (q, ok) => {
  expect(matchesBook(book, q)).toBe(ok);
});

it('CSV는 한글이 깨지지 않고, 수식으로 실행되지 않는다', () => {
  expect(toCsv([['이름', -500], ['=1+1', 3], ['가,"나"', 0]])).toBe('\uFEFF이름,-500\r\n\'=1+1,3\r\n"가,""나""",0\r\n');
});

describe('링크 미리보기', () => {
  const html = readFileSync('index.html', 'utf8');
  it('제목과 설명을 책 내용으로 바꾸고, 태그를 끼워 넣을 수 없다', () => {
    const page = rewriteMeta(html, '"><script>alert(1)</script> $& 책', '6,300원', 'https://g.test/books/a');
    expect(page).not.toContain('<script>alert');
    expect(page).toContain('og:title" content="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt; $&amp; 책"');
    expect(page).toContain('og:url" content="https://g.test/books/a"');
    expect(page.match(/6,300원/g)).toHaveLength(2);
    expect(page).toContain('og:image" content="%SITE_URL%/og.png"');
  });
});

it('오늘과 내일은 한국 시간으로 센다', () => {
  const late = Date.parse('2027-01-03T16:00:00Z'); // 한국은 1월 4일 새벽 1시
  expect([nearDate('2027-01-04', late), nearDate('2027-01-05', late), nearDate('2027-01-06', late)]).toEqual(['오늘', '내일', '1월 6일 (수)']);
});

it('캘린더에는 받는 날 하루 일정으로 들어간다', () => {
  const url = new URL(calendarUrl({ id: 'GN1', pickupDate: '2026-12-31', pickupPlace: '도서관 · 점심시간', items: [{ bookId: 'a', title: '가 & 나', price: 1 }] }));
  expect(url.searchParams.get('dates')).toBe('20261231/20270101');
  expect(url.searchParams.get('details')).toBe('가 & 나\n주문번호 GN1');
});

describe('백업에서 되살리기', () => {
  const file = (data: object) => parseBackup(JSON.stringify({ kind: 'ginie-backup', savedAt: '', data }));
  it('없는 것만 넣고, 예약 중이던 책은 다시 팔지 않는다', () => {
    const backup = file({
      books: { a: { title: '가', status: '판매중' }, b: { title: '나', status: '예약중', orderId: 'GN1' }, c: { title: '다', status: '판매중' } },
      users: { x: { email: 'x' } },
      settings: { main: { accountNumber: '1' } },
      articles: { '../users/x': { headline: 'h' } },
    });
    expect(missingRows(backup, { books: new Set(['a']) })).toEqual([
      ['books/b', { title: '나', status: '판매 완료', orderId: '' }],
      ['books/c', { title: '다', status: '판매중' }],
    ]);
  });
  it.each(['', '[]', 'null', '{"data":{}}'])('다른 파일 %s 은 거절한다', (text) => {
    expect(() => parseBackup(text)).toThrow('백업 파일이 아닙니다');
  });
});
