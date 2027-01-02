# Illustrated classic theme (first art pack)

The Triades game uses the same 24 symbols with a new original, AI-generated
2.5D illustration for each symbol. Gameplay, symbol IDs, seeds, points and
saves are unchanged. Settings → Γραφικά Τριάδων switches the classic theme
between Εικονογράφηση (default) and Emoji on this device. All other themes
keep their existing emoji graphics. A failed symbol image falls back to emoji.

Assets: 24 transparent 128 × 128 WebP symbols plus an 800 × 1200 garden scene,
committed as base64 just like existing PWA artwork. Vite decodes them on a
clean dev/build and Workbox includes them in offline precache. To regenerate
from the original 6 × 4 transparent art sheet and portrait background:

```sh
node scripts/build-triades-art.mjs atlas.png garden.png
```

This requires ImageMagick 7. The script cuts the grid, keeps the largest
connected alpha component, normalizes each icon to a square with padding
and compresses it. Verify the 24 objects and ordering visually before
committing a replacement.

The icons were designed for clear silhouettes and readable color at phone
size. The pale tinted tile face, strong outline, dimmed covered state,
and gold hint state maintain the existing visual distinction cues.
