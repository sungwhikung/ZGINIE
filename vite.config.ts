import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// 사이트 주소는 wrangler.jsonc 한 곳에만 적는다.
const siteUrl = /"SITE_URL": "([^"]+)"/.exec(readFileSync('wrangler.jsonc', 'utf8'))?.[1];
if (!siteUrl) throw new Error('wrangler.jsonc에 SITE_URL이 없습니다.');

export default defineConfig(({ mode }) => ({
  plugins: [react(), { name: 'site-url', transformIndexHtml: (html: string) => html.replaceAll('%SITE_URL%', siteUrl) }],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1000,
    // 개발 중에 dist를 통째로 비우면 wrangler dev가 파일을 놓쳐 404가 난다.
    emptyOutDir: mode !== 'development',
  },
}));
