import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // 아티팩트 등 하위 경로에서 열려도 자원을 찾도록 상대경로로 낸다
  base: './',
  plugins: [react()],
  server: { host: '127.0.0.1', port: 5173 },
  test: { environment: 'node', include: ['test/**/*.test.ts'] },
});
