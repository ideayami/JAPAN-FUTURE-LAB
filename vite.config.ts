import { defineConfig } from 'vite';

// GitHub Pages のプロジェクトサイト（https://<user>.github.io/<repo>/）でも
// ローカルプレビューでも動くよう、相対パスで出力する。
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
