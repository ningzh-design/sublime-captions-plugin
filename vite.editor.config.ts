import path from 'node:path';
import { fileURLToPath } from 'node:url';
import autoprefixer from 'autoprefixer';
import tailwindcss from 'tailwindcss';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import theme from './tailwind.config.js';

const root = path.dirname(fileURLToPath(import.meta.url));

/** Files whose Tailwind classes end up in the editor's styles. */
const sources = ['editor/**/*.{ts,tsx}', 'components/**/*.tsx', 'features/**/*.tsx'];

/** The editor, built as a page for the plugin's local server. */
export default defineConfig({
  root: path.join(root, 'editor'),
  publicDir: false,
  // Loaded from the local server, which only sends files from this folder.
  build: { outDir: path.join(root, 'plugin/dist/editor'), emptyOutDir: true, assetsInlineLimit: 0 },
  css: {
    postcss: {
      plugins: [tailwindcss({ ...theme, content: sources.map((file) => path.join(root, file)) }), autoprefixer()],
    },
  },
  plugins: [react()],
});
