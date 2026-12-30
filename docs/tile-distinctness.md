# Tile distinctness in «Τριάδες»

Why the tiles look the way they do, in plain terms. The game is a visual
search task: the player scans many overlapping tiles and must spot three
of a kind. Research on visual search and perception points to a few
reliable levers, and the 2026-12-30 pass applied all of them.

## Principles applied

- **Bigger is easier.** Search gets faster and more accurate as the target
  grows on the retina, so the board was given more of the screen (slimmer
  top bar, pills, tray and boosters on the play screen) and the symbol
  glyph now fills about 70% of its tile instead of about 63%. At
  360×660 the board grows from ~329px to the full 344px width, a tile
  from ~47px to ~49px in solo play (and ~37.5px to ~40.3px with three
  battle opponents), and the glyph from ~29.5px to ~33.8px.
- **Shape + colour, never colour alone.** Identity is coded redundantly:
  every symbol has a distinct silhouette *and* its own tile tint. The 24
  tints in each theme are spread evenly around the colour wheel (15°
  apart, permuted so list neighbours are far apart), so no two symbols
  share a tint family. This also keeps the game playable for players
  with colour-vision deficiency: no pair is separated only by a
  red-versus-green difference, because the shapes always differ too.
- **No confusable pairs.** All seven themes were audited symbol by
  symbol for pairs sharing both silhouette and dominant colour at phone
  size (two stars, Santa/Mrs Claus, cake/cupcake, dog/cat faces, the
  many round beige foods and the many drink cups, gold coin/full moon,
  and so on). Near-duplicates were replaced with symbols of a different
  silhouette, hue and internal detail while keeping each theme coherent.
  A regression test forbids the worst pairs from ever coexisting again.
- **Figure–ground separation and crowding.** Overlapping tiles are the
  hard case: neighbours crowd each other and blur boundaries. Tiles now
  have a thick, dark, saturated outline and a stronger tint gradient, so
  each tile reads as a separate object against the scenery and against
  the tiles under it.
- **Covered means dimmer, not unidentifiable.** Covered tiles take a
  clear luminance and saturation step down (grey-blue face, dark grey
  outline), which the eye reads instantly as "not available", while the
  symbol itself stays recognisable so players can plan ahead.
- **Consistent optical size.** Tiny glyphs (keys, feathers, chopsticks)
  were replaced with symbols that fill their tile like the rest, so no
  symbol is harder to spot merely because its artwork is small.

## What to check on a device

Refresh, then play one solo level and one battle: tiles should look
larger, each symbol should have its own pastel tint with a dark outline,
covered tiles should read as grey but still be nameable, and no two
symbols on the board should make you hesitate over which is which.
