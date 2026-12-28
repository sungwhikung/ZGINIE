import type { BookFacts } from '../shared/types.ts';
import type { Env } from './env.ts';
import { ApiError } from './http.ts';

interface KakaoBook {
  title?: string;
  authors?: string[];
  publisher?: string;
  price?: number;
  datetime?: string;
  contents?: string;
}

/** 카카오 책 검색으로 제목, 저자, 정가를 찾는다. */
export async function lookupIsbn(env: Env, value: unknown): Promise<BookFacts> {
  const isbn = String(value ?? '').replace(/[\s-]/g, '');
  if (!/^(\d{13}|\d{9}[\dXx])$/.test(isbn)) throw new ApiError(400, 'bad_isbn', 'ISBN은 숫자 13자리나 10자리로 입력해 주세요.');
  if (!env.KAKAO_REST_KEY)
    throw new ApiError(400, 'no_key', '책 검색 키가 아직 없습니다. README의 ‘책 정보 자동 입력’을 보고 넣어 주세요.');
  const res = await fetch(`https://dapi.kakao.com/v3/search/book?target=isbn&size=1&query=${isbn}`, {
    headers: { Authorization: `KakaoAK ${env.KAKAO_REST_KEY}` },
    signal: AbortSignal.timeout(6000),
  }).catch(() => null);
  if (!res?.ok) {
    console.error('책 검색 실패', res?.status);
    throw new ApiError(502, 'lookup_failed', '책 정보를 가져오지 못했습니다. 직접 입력해 주세요.');
  }
  const book = ((await res.json()) as { documents?: KakaoBook[] }).documents?.[0];
  if (!book?.title) throw new ApiError(404, 'no_book', '이 ISBN의 책을 찾지 못했습니다. 직접 입력해 주세요.');
  return {
    isbn,
    title: book.title.slice(0, 120),
    author: [book.authors?.join(', '), book.publisher].filter(Boolean).join(' · ').slice(0, 80),
    originalPrice: Number(book.price) > 0 ? Number(book.price) : 0,
    year: /^\d{4}/.exec(book.datetime ?? '')?.[0] ?? '',
    description: (book.contents ?? '').slice(0, 3000),
  };
}
