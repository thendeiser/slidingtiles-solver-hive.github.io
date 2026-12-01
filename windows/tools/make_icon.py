#!/usr/bin/env python3
"""tools/make_icon.py -- generate ../icon.ico (the app icon for the exe build).

A tiny sliding-tiles motif: golden frame, 2x2 colored quadrants, the hidden
tile peeking in from the top-right. Deterministic, so the CI build can just
regenerate it (keeps binaries out of the repo).

Requires Pillow:  pip install pillow
"""
import os

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), "icon.ico")

S = 256
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# dark red-brick background, rounded
d.rounded_rectangle([4, 4, S - 4, S - 4], radius=24, fill=(140, 26, 26, 255))

# golden frame
d.rounded_rectangle([20, 20, S - 20, S - 20], radius=14,
                    outline=(243, 198, 87, 255), width=14)
d.rounded_rectangle([27, 27, S - 27, S - 27], radius=10,
                    outline=(255, 232, 160, 255), width=5)

# the 2x2 creature quadrants (red, green, purple, blue backgrounds)
pad = 40
cell = (S - 2 * pad) // 2
colors = [(196, 60, 60, 255), (70, 150, 84, 255),
          (110, 60, 150, 255), (60, 96, 170, 255)]
for i, col in enumerate(colors):
    r, c = divmod(i, 2)
    x0, y0 = pad + c * cell, pad + r * cell
    d.rounded_rectangle([x0 + 3, y0 + 3, x0 + cell - 3, y0 + cell - 3],
                        radius=10, fill=col)

# a small pixel creature body in each quadrant (lighter tone)
bodies = [(230, 120, 120, 255), (150, 210, 160, 255),
          (190, 150, 220, 255), (150, 180, 230, 255)]
for i, col in enumerate(bodies):
    r, c = divmod(i, 2)
    x0, y0 = pad + c * cell, pad + r * cell
    bx, by = x0 + cell // 4, y0 + cell // 4
    d.rounded_rectangle([bx, by, bx + cell // 2, by + cell // 2],
                        radius=12, fill=col)

# yellow center accent (the four-quadrant junction square)
mid = S // 2
d.rounded_rectangle([mid - 14, mid - 14, mid + 14, mid + 14], radius=6,
                    fill=(255, 224, 130, 255))

# hidden tile sliding in from the top-right corner
d.rounded_rectangle([S - 62, 24, S - 24, 62], radius=10,
                    fill=(255, 224, 130, 255), outline=(140, 26, 26, 255),
                    width=5)

img.save(OUT, format="ICO",
         sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64),
                (128, 128), (256, 256)])
print("wrote", OUT)

# The CI exe build runs PyInstaller with `--specpath build`, and PyInstaller
# anchors a relative --icon path ("windows/icon.ico") to that spec path: it
# looks the icon up at build\windows\icon.ico (that anchoring made the build
# fail with "Icon input file ...\build\windows\icon.ico not found"). Write a
# second copy at that exact spot so the automated exe build finds it. The
# copy lives in the build work area only -- `--clean` clears
# build\<specname>\, not build\ itself, so it survives the build -- and it
# is generated, never committed.
ROOT = os.path.dirname(os.path.dirname(HERE))            # .../<repo>
CI_OUT = os.path.join(ROOT, "build", "windows", "icon.ico")
try:
    os.makedirs(os.path.dirname(CI_OUT), exist_ok=True)
    with open(OUT, "rb") as src, open(CI_OUT, "wb") as dst:
        dst.write(src.read())
    print("wrote", CI_OUT)
except OSError as exc:
    print("note: could not copy the icon for the CI build:", exc)
