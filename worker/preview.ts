import { won } from '../shared/policy.ts';
import type { Catalog } from '../shared/types.ts';
import { catalogFetch } from './catalog.ts';
import type { Env } from './env.ts';

const escape = (s: string) =>
  s.replace(/\s+/g, ' ').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** 메신저에 책이나 기사 주소를 보냈을 때 그 제목이 보이도록 미리보기 정보를 바꾼다. */
export function rewriteMeta(html: string, title: string, description: string, url: string): string {
  const set = (page: string, key: string, value: string) =>
    page.replace(new RegExp(`(<meta (?:name|property)="${key}" content=")[^"]*`), (_, head: string) => head + escape(value));
  let page = html.replace(/<title>[^<]*/, () => `<title>${escape(title)}`);
  page = set(page, 'og:title', title);
  page = set(page, 'og:url', url);
  page = set(page, 'description', description);
  return set(page, 'og:description', description);
}

export async function withPreview(req: Request, env: Env): Promise<Response> {
  const page = await env.ASSETS.fetch(req);
  const [, kind, id] = /^\/(books|weekly)\/([\w-]{1,100})\/?$/.exec(new URL(req.url).pathname) ?? [];
  if (!id || req.method !== 'GET' || page.status !== 200 || !page.headers.get('Content-Type')?.includes('text/html')) return page;
  let meta: [title: string, description: string] | null = null;
  try {
    const { books, articles } = (await (await catalogFetch(env, new Request('https://catalog/api/catalog'))).json()) as Catalog;
    const book = kind === 'books' ? books.find((b) => b.id === id) : undefined;
    const article = kind === 'weekly' ? articles.find((a) => a.id === id) : undefined;
    if (book) meta = [book.title, `${won(book.price)} · 검수 등급 ${book.grade} · ${book.status}`];
    if (article) meta = [article.headline, article.subtitle];
  } catch (err) {
    console.error('미리보기 정보를 만들지 못했습니다', err);
  }
  if (!meta) return page;
  const headers = new Headers(page.headers);
  headers.delete('ETag');
  headers.delete('Content-Length');
  return new Response(rewriteMeta(await page.text(), `${meta[0]} | GINIE`, meta[1], `${env.SITE_URL}/${kind}/${id}`), { headers });
}
