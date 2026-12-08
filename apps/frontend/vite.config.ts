import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/auth': 'http://localhost:3000',
      '/dashboard': 'http://localhost:3000',
      '/operations': 'http://localhost:3000',
      '/orders': 'http://localhost:3000',
      '/onramp': 'http://localhost:3000',
      '/admin': 'http://localhost:3000',
      '/positions': 'http://localhost:3000',
      '/risk': 'http://localhost:3000',
    },
  },
});
