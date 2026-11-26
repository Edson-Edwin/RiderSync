import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

const privateProxyLogs = {
  name: 'private-proxy-logs',
  apply: 'serve',
  configResolved({ logger }) {
    const report = logger.error.bind(logger);
    logger.error = (message, options) => {
      // Vite includes the request URL and an upstream error stack on connection failures.
      const proxy = /^(http|ws) proxy(?: socket)? error:/i.exec(stripVTControlCharacters(message));
      if (!proxy) return report(message, options);
      const code = options?.error?.code;
      const reason = ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND'].includes(code) ? ` (${code})` : '';
      return report(`${proxy[1]} proxy connection failed${reason}`, options);
    };
  },
};

export default defineConfig({
  plugins: [react(), privateProxyLogs],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 3000,
    host: true,
    proxy: {
      '/api': {
        target: process.env.VITE_API_PROXY_TARGET || 'http://localhost:8001',
        changeOrigin: true,
        secure: false,
      },
      '/ws': {
        target: process.env.VITE_API_PROXY_TARGET || 'http://localhost:8001',
        changeOrigin: true,
        secure: false,
      },
    },
  },
  test: {
    globals: true,
    environment: 'happy-dom',
    setupFiles: './src/setupTests.js',
    exclude: ['node_modules', 'e2e/**', 'dist'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      exclude: ['node_modules/', 'src/setupTests.js', 'e2e/'],
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('/node_modules/')) return;
          if (/\/(react|react-dom|react-router|react-router-dom|scheduler|@tanstack)\//.test(id)) return 'vendor-react';
          if (id.includes('/maplibre-gl/')) return 'vendor-map';
          if (/\/(framer-motion|motion-dom|motion-utils|gsap)\//.test(id)) return 'vendor-motion';
          if (id.includes('/three/')) return 'vendor-3d';
        }
      }
    }
  }
});

