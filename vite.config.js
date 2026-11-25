import { defineConfig } from 'vite';

// 127.0.0.1 keeps the dev server off the network; Chrome treats it as a secure context,
// which the on-device model needs.
export default defineConfig({
  server: { host: '127.0.0.1', port: 5173 },
  preview: { host: '127.0.0.1', port: 4173 },
});
