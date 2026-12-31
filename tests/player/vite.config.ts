import { defineConfig } from 'vite';

/** One file that runs on the Node.js of the device. */
export default defineConfig({
  ssr: { noExternal: true },
  build: {
    ssr: 'src/interrupt-main.ts',
    target: 'node22',
    rollupOptions: { output: { entryFileNames: 'interrupt.js' } },
  },
});
