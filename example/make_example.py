#!/usr/bin/env python3
"""Generate the pfp-machine worked example art.

Everything here is drawn from scratch with PIL — gradient skies,
geometric ships, dot patterns. No external artwork is used or copied.
Run:  python3 make_example.py   (writes PNGs next to this script)
"""
import math
import os
import random
from PIL import Image, ImageDraw

SIZE = 400
HERE = os.path.dirname(os.path.abspath(__file__))


def gradient(top, bottom):
    img = Image.new("RGB", (SIZE, SIZE))
    px = img.load()
    for y in range(SIZE):
        t = y / (SIZE - 1)
        px_row = tuple(round(top[i] + (bottom[i] - top[i]) * t) for i in range(3))
        for x in range(SIZE):
            px[x, y] = px_row
    return img.convert("RGBA")


def save(img, *parts):
    path = os.path.join(HERE, *parts)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path)
    print("wrote", os.path.relpath(path, HERE))


# --- Backgrounds: vertical gradients -------------------------------------
save(gradient((255, 150, 80), (70, 25, 100)), "background", "dawn.png")
save(gradient((25, 30, 95), (130, 60, 190)), "background", "dusk.png")
save(gradient((4, 22, 22), (18, 85, 70)), "background", "void.png")

# --- Ships: simple geometric polygons on transparency ---------------------
def blank():
    return Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))


dart = blank()
d = ImageDraw.Draw(dart)
d.polygon([(200, 90), (245, 260), (200, 225), (155, 260)], fill=(0, 220, 255, 255), outline=(0, 90, 120, 255))
d.polygon([(200, 150), (222, 250), (200, 228), (178, 250)], fill=(0, 140, 190, 255))
d.ellipse([188, 150, 212, 178], fill=(230, 250, 255, 255), outline=(0, 90, 120, 255))
d.rectangle([196, 260, 204, 300], fill=(255, 170, 40, 255))
save(dart, "ship", "dart.png")

wing = blank()
d = ImageDraw.Draw(wing)
d.polygon([(200, 110), (215, 190), (330, 250), (320, 285), (215, 245), (200, 265),
           (185, 245), (80, 285), (70, 250), (185, 190)], fill=(255, 0, 160, 255), outline=(110, 0, 70, 255))
d.ellipse([186, 140, 214, 172], fill=(255, 230, 250, 255), outline=(110, 0, 70, 255))
d.rectangle([192, 265, 208, 298], fill=(255, 200, 60, 255))
save(wing, "ship", "wing.png")

orb = blank()
d = ImageDraw.Draw(orb)
d.ellipse([130, 120, 270, 260], fill=(255, 210, 0, 255), outline=(140, 100, 0, 255), width=3)
d.ellipse([160, 148, 240, 228], fill=(255, 235, 150, 255))
d.ellipse([186, 172, 214, 200], fill=(60, 60, 70, 255))
d.arc([110, 100, 290, 280], start=20, end=160, fill=(255, 120, 0, 255), width=6)
d.arc([110, 100, 290, 280], start=200, end=340, fill=(255, 120, 0, 255), width=6)
save(orb, "ship", "orb.png")

# --- Sparkle: dot patterns on transparency --------------------------------
stars = blank()
d = ImageDraw.Draw(stars)
rng = random.Random(1234)  # fixed seed: the example art is stable
for _ in range(90):
    x, y = rng.randrange(SIZE), rng.randrange(SIZE)
    r = rng.choice([1, 1, 2, 2, 3])
    d.ellipse([x - r, y - r, x + r, y + r], fill=(255, 255, 255, 235))
save(stars, "sparkle", "stars.png")

ring = blank()
d = ImageDraw.Draw(ring)
cx = cy = SIZE // 2
for i in range(28):
    ang = 2 * math.pi * i / 28
    x, y = cx + 165 * math.cos(ang), cy + 165 * math.sin(ang)
    d.ellipse([x - 3, y - 3, x + 3, y + 3], fill=(255, 215, 90, 255))
for (x, y) in [(60, 60), (340, 70), (70, 330), (330, 335)]:
    d.line([x - 9, y, x + 9, y], fill=(255, 215, 90, 255), width=2)
    d.line([x, y - 9, x, y + 9], fill=(255, 215, 90, 255), width=2)
save(ring, "sparkle", "ring.png")

print("example art done")
