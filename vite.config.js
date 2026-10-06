import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: { target: 'esnext' },   // main.js 用了顶层 await
});
