import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { toCsv } from '../../shared/csv.ts';
import { matchesBook } from '../../shared/policy.ts';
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
