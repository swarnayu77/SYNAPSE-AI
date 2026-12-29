import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    base: '/app/',
    publicDir: false as const,
    build: {
      outDir: 'dist/app',
      emptyOutDir: true,
    },
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build' as const,
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const distAppDir = path.resolve(distDir, 'app');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distAppDir, 'src/assets');
          if (fs.existsSync(distAppDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
          // Ensure standalone landing page is also copied for production static hosting
          const publicDir = path.resolve(__dirname, 'public');
          if (fs.existsSync(publicDir)) {
            fs.cpSync(publicDir, distDir, {recursive: true, force: true});
          }
        },
      },
    ],
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react-router-dom',
        'lucide-react',
        'zustand',
        '@tanstack/react-query',
        'recharts',
      ],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
