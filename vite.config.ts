import { createLogger, defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';

const logger = createLogger();
const origLoggerError = logger.error.bind(logger);
logger.error = (msg, options) => {
  const errCode = (options?.error as NodeJS.ErrnoException | undefined)?.code;
  if (
    typeof msg === 'string' &&
    msg.includes('ws proxy socket error') &&
    (errCode === 'ECONNABORTED' || errCode === 'ECONNRESET' || errCode === 'EPIPE')
  ) {
    return;
  }
  origLoggerError(msg, options);
};

export default defineConfig({
  customLogger: logger,
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@shared': path.resolve(__dirname, 'shared'),
    },
  },
  server: {
    port: 5173,
    watch: {
      ignored: ['**/data/**', '**/dist/**'],
    },
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://localhost:3001',
        ws: true,
      },
    },
  },
});
