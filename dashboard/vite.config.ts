import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // Proxy API requests to the dashboard server
      // Note: Port 5001 used instead of 5000 to avoid macOS AirPlay Receiver conflict
      '/api': {
        target: 'http://localhost:5001',
        changeOrigin: true,
      },
      // Proxy Socket.IO WebSocket connections
      '/socket.io': {
        target: 'http://localhost:5001',
        changeOrigin: true,
        ws: true,
      },
      // Proxy dashboard WebSocket connections
      '/dashboard-ws': {
        target: 'http://localhost:5001',
        changeOrigin: true,
        ws: true,
      },
    },
  },
  build: {
    // Build to dist folder within dashboard directory for standalone deployment
    outDir: './dist',
    emptyOutDir: true,
    sourcemap: false,
    cssCodeSplit: true,
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-router-dom'],
          charts: ['recharts'],
          query: ['@tanstack/react-query'],
        },
      },
    },
  },
})
