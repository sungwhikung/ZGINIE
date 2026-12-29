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
    // 거의 바뀌지 않는 라이브러리를 따로 두면 배포한 뒤에 다시 받을 양이 줄어든다.
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'vendor', test: /node_modules/ }] } } },
    emptyOutDir: mode !== 'development',
  },
}));
