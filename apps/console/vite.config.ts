import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

/** Ships the font licence with the fonts, as the licence requires. */
const fontLicence: Plugin = {
  name: 'font-licence',
  generateBundle() {
    this.emitFile({
      type: 'asset',
      fileName: 'licenses/noto-sans.txt',
      source: readFileSync(
        fileURLToPath(
          new URL(
            'node_modules/@fontsource/noto-sans/LICENSE',
            new URL('../../packages/display/', import.meta.url),
          ),
        ),
      ),
    });
  },
};

export default defineConfig({
  plugins: [fontLicence],
  build: {
    // The content security policy forbids data URLs and inline scripts.
    assetsInlineLimit: 0,
    modulePreload: false,
    license: { fileName: 'licenses/scripts.md' },
  },
});
