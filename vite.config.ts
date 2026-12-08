import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { nimiAppVitePlugin } from '@nimiplatform/app-tools/vite';

const appRoot = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  base: './',
  cacheDir: '.vite',
  optimizeDeps: { entries: ['index.html'] },
  // The bootstrap creates the root once; only components participate in Fast Refresh.
  plugins: [
    nimiAppVitePlugin({ root: appRoot }),
    react({ exclude: [/\/node_modules\//, /\/src\/main\.tsx$/] }),
    tailwindcss(),
  ],
  server: {
    watch: { ignored: ['**/.nimi/local/**', '**/dist/**', '**/dist-electron/**', '**/dist-electron-package/**', '**/dist-web/**', '**/dist-mobile/**', '**/android/**/build/**', '**/android/app/src/main/assets/public/**'] },
  },
  build: { outDir: 'dist' },
  resolve: {
    alias: { '@': fileURLToPath(new URL('./frontend/src',import.meta.url)) },
    dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
  },
});
