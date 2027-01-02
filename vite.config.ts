// No @types/node in this project; the node: imports below are used
// only by the build-time asset decoder and typed loosely on purpose.
// @ts-ignore
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
// @ts-ignore
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

declare const Buffer: { from(data: string, encoding: string): Uint8Array };

/**
 * Illustrated artwork (solitaire, necklace chapter scenes) is stored as
 * base64 text (assets/<game>/*.webp.b64), like the PWA icons, so the
 * repository snapshot stays text-only and no workflow step is needed.
 * This plugin decodes it into public/<game>/*.webp (gitignored) before
 * Vite copies the public directory, so a clean clone builds and
 * precaches the images as usual.
 */
function decodeBase64Assets(): Plugin {
  let root = '.';
  const decode = (): void => {
    for (const game of ['solitaire', 'necklace']) {
      const sourceDir = join(root, 'assets', game);
      if (!existsSync(sourceDir)) continue;
      const targetDir = join(root, 'public', game);
      mkdirSync(targetDir, { recursive: true });
      for (const file of readdirSync(sourceDir)) {
        if (!file.endsWith('.webp.b64')) continue;
        const encoded = readFileSync(join(sourceDir, file), 'utf8');
        writeFileSync(join(targetDir, file.slice(0, -'.b64'.length)), Buffer.from(encoded, 'base64'));
      }
    }
  };
  return {
    name: 'decode-solitaire-assets',
    configResolved(config) {
      root = config.root;
      // Also decode here: the dev server snapshots the public file list
      // before configureServer hooks run, so a clean clone's first
      // `npm run dev` would otherwise miss the images until a restart.
      decode();
    },
    buildStart() {
      decode();
    },
    configureServer() {
      decode();
    },
  };
}

export default defineConfig({
  // Relative asset paths: the same build works at a domain root,
  // under a subpath (e.g. GitHub Pages project sites), and inside Capacitor.
  base: './',
  plugins: [
    decodeBase64Assets(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png'],
      manifest: {
        name: 'Τριάδες — Παιχνίδι πλακιδίων',
        short_name: 'Τριάδες',
        description: 'Πρωτότυπο παιχνίδι ταιριάσματος τριών πλακιδίων. Παίζεται και offline.',
        lang: 'el',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#fff7e8',
        theme_color: '#2f9e6e',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,webmanifest,webp}'],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
      },
      devOptions: { enabled: false },
    }),
  ],
});
