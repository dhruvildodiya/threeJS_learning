import { defineConfig } from 'vite';

export default defineConfig({
  assetsInclude: ['**/*.glb', '**/*.gltf'],
  build: {
    target: 'esnext',
  },
  server: {
    host: true,
    port: 5177,
  },
});
