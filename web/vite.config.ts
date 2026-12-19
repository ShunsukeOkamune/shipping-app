import { defineConfig } from 'vite';

export default defineConfig({
  // GitHub Pages のサブフォルダ（/リポジトリ名/）でも動くよう、相対パスで出力する
  base: './',
  build: {
    outDir: 'dist',
    target: 'es2020',
  },
  server: {
    port: 5173,
  },
});
