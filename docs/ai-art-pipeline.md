# Making layer art with an image model — the field-test guide

The PFP Machine wants transparent PNG layers, all one size, stacked in
order. Hand-drawn layer art arrives that way. **AI-generated layer art
does not** — and the gap is not the machine's fault or the model's; it
is three specific mismatches, each with a working fix. All three were
learned the hard way generating *Circuit & Steam* (24 steampunk-robot
cards, 6 layers × 5 traits, every image model-generated, Christmas Eve
2026) and are written down here so the next agent doesn't relearn them.

## Lesson 1 — No transparency: generate on magenta, key it, and SAMPLE the key color

Image models cannot emit transparent PNGs. The standard workaround:

1. Prompt every part onto a **flat, solid magenta background**
   ("completely flat solid pure magenta background, hex FF00FF, evenly
   lit, no shadows, no gradient, nothing else in the image").
   Backgrounds (the back layer) need no keying — generate them
   full-bleed. Frames/borders get magenta **inside and outside** the
   frame; only the frame itself is drawn.
2. Chroma-key the magenta out (a per-pixel distance key in PIL/numpy
   is plenty: alpha ramps up with distance from the key color, plus a
   despill pass that pulls red/blue down toward green on edge pixels,
   where magenta fringe lives).

**The catch:** the model's "pure magenta" is a *different pink in
every image* — some come back near FF00FF, others visibly pinker
(lower blue). A keyer aimed at one fixed FF00FF will silently fail on
the pinker images and return them fully opaque. So **sample each
image's own background color** and key against the sample:

- Parts: median color of the four **corners** (parts never touch the
  corners).
- Frames/borders: median color of the **center** (the frame's inner
  opening is background-colored; the corners are frame).

Sanity-check the result numerically: report each keyed layer's
coverage (fraction of pixels with alpha > 128). A part that keys to
~1.0 coverage didn't key at all; a part at ~0.0 got eaten. In the
field test, healthy coverages ran ≈ 0.36–0.52 for bodies, 0.16–0.29
for arms, 0.34–0.46 for frames.

## Lesson 2 — Place parts by their STRONG-alpha bounding box

After keying, every part has faint residue: stray pixels at alpha
1–50, leftovers of the key's soft edge. The naive bounding box
(any alpha > 0) **includes that residue** and can stretch hundreds of
pixels past the visible part. Place a part by its naive box and it
floats — in the field test, heads sat 170 px above their sockets
because invisible residue extended their boxes downward.

The fix:

- Compute the bounding box from **strong alpha only (alpha > 128)** —
  the part you can actually see.
- Apply an **alpha floor** while you're at it: zero out alpha below
  ~40. It makes every later measurement honest and the edges cleaner.

## Lesson 3 — Generated parts arrive unposed: normalize per layer

A model asked for "a head, centered, 30% from the top" produces five
heads at five sizes in five positions. You cannot stack raw outputs;
you **normalize each layer to a placement rule**, measured from the
strong-alpha box (Lesson 2):

- Decide each layer's rule from the composition: a target width, and
  an anchor (canvas edge, bottom, or an overlap with the layer below).
- Measure the receiving layer too. In the field test the bodies'
  neck-socket band was found by scanning the strong-alpha rows in
  the center column band: sockets went solid at y ≈ 440 on a
  1024 canvas. The head rule was then "seat the head's strong-alpha
  bottom at y = 505" — a deliberate ~60 px overlap into the socket
  band, so the neck plate lands *in* the socket instead of hovering
  over it.
- Overlap beats abutting. Parts generated separately never meet
  exactly; a modest overlap at the joints reads as assembly, a 2 px
  gap reads as a mistake.

### Worked example — Circuit & Steam (canvas 1024 × 1024)

| Layer | Rule |
|---|---|
| Background | Full-bleed, no keying, no placement |
| Body | Strong-alpha box scaled to width **640**, centered, **bottom-anchored at y = 1015** |
| Left arm | Scaled to width **500**, left edge at x = 25, top at y = 420 |
| Right arm | Scaled to width **500**, right edge at x = 999, top at y = 420 |
| Head | Scaled to width **340**, centered, strong-alpha **bottom at y = 505** (overlapping the bodies' socket band, solid from ≈ 440) |
| Border | Keyed from its center sample, no placement — the frame already fills the canvas |

Stack order was Background → Body → Left Arm → Right Arm → Head →
Border. One composite test card was eyeballed before the run; then
the headless runner (`examples/headless/run.mjs`) rolled all 24
pieces from seed `steam-test-1`. The full-size results still show a
faint magenta fringe on some edges and the tallest heads crowd the
frame's top bar — honest test-run flaws, named here so nobody
mistakes this pipeline for a finished art department. What it *does*
prove: an agent can go from "six layer ideas" to a finished,
reproducible collection with no human touching an image editor.

## Checklist

1. Prompt parts on flat magenta; backgrounds full-bleed; frames
   magenta inside and out.
2. Key each image against **its own sampled** background color
   (corners for parts, center for frames); despill the edges.
3. Zero alpha < ~40; measure **strong-alpha** boxes only.
4. Check coverage numbers per layer — ~1.0 or ~0.0 means the key
   failed on that image.
5. Write a placement rule per layer (width + anchor + overlap),
   measured against the layers it must join.
6. Composite **one** test card and look at it before rolling the run.
7. Name traits by sight, not by generation order — parallel image
   calls land in the folder in whatever order they finish.
