import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1000,
    // 개발 중에 dist를 통째로 비우면 wrangler dev가 파일을 놓쳐 404가 난다.
    emptyOutDir: mode !== 'development',
  },
}));
