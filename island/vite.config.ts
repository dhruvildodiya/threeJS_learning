import { defineConfig } from 'vite';

export default defineConfig({
  assetsInclude: ['**/*.glb'],
  build: {
    target: 'esnext',
  },
  server: {
    host: true,
    port: 5176,
  },
});
