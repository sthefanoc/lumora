import { defineConfig } from 'vite';

/** Bundles each program of the device into one file without dependencies. */
export default defineConfig({
  ssr: { noExternal: true },
  build: {
    ssr: true,
    target: 'node22',
    outDir: 'dist/bundle',
    rollupOptions: {
      input: {
        player: 'src/player-main.ts',
        agent: '../apps/agent/src/main.ts',
        kiosk: 'src/kiosk-main.ts',
        provision: 'src/provision-main.ts',
        'measure-expiry': 'src/measure-expiry-main.ts',
      },
      output: { entryFileNames: '[name].js', chunkFileNames: '[name].js' },
    },
  },
});
