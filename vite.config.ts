import { defineConfig } from 'vite';
// base './' so the build works from any static host path (GitHub Pages project sites, Cloudflare Pages, etc.)
export default defineConfig({ base: './', build: { target: 'es2022' }, test: { include: ['tests/**/*.test.ts'] } });
