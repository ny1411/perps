import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/auth': 'http://localhost:3000',
      '/orders': 'http://localhost:3000',
      '/onramp': 'http://localhost:3000',
      '/admin': 'http://localhost:3000',
      '/positions': 'http://localhost:3000',
      '/fees': 'http://localhost:3000',
    },
  },
});
