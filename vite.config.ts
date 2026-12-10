import preact from '@preact/preset-vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [preact()],
  base: './',
  // 페이스 측정은 오래 걸려 따로 돌린다: npm run pace
  test: { include: [process.env.PACE ? 'tests/pace/**/*.test.ts' : 'tests/core/**/*.test.ts'] },
});
