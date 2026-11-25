import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// 两种构建：
//   npm run build         —— 常规多文件产物进 dist/（PWA/局域网伺服通道，dtl 用）
//   npm run build:single  —— 单 HTML 分享版进 dist-single/：JS 全内联 + bgm.mp3
//                            转 base64 data URI（assetsInlineLimit 由插件拉满）。
//                            publicDir 关掉，manifest/图标不出现在分享产物里
export default defineConfig(({ mode }) => ({
  base: './',
  build: {
    outDir: mode === 'single' ? 'dist-single' : 'dist',
    chunkSizeWarningLimit: 2000,
  },
  plugins: mode === 'single' ? [viteSingleFile()] : [],
  publicDir: mode === 'single' ? false : 'public',
}));
