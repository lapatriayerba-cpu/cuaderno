"""Genera los íconos de la app (hoja de cuaderno con tilde) en public/icons/."""
import os
import sys
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'icons')
os.makedirs(OUT, exist_ok=True)

COBALT = (36, 71, 214)
PAPER = (255, 255, 255)
RULE = (214, 222, 240)
MARGIN = (205, 62, 62)
INK = (20, 33, 61)
BASE = 1024


def draw_base():
    im = Image.new('RGB', (BASE, BASE), COBALT)
    d = ImageDraw.Draw(im)
    # hoja: dentro de la zona segura de los íconos "maskable" (80% central)
    w, h = 0.50 * BASE, 0.58 * BASE
    x0, y0 = (BASE - w) / 2, (BASE - h) / 2
    x1, y1 = x0 + w, y0 + h
    d.rounded_rectangle((x0 + 10, y0 + 18, x1 + 10, y1 + 18), radius=0.05 * BASE, fill=(26, 54, 170))  # sombra
    d.rounded_rectangle((x0, y0, x1, y1), radius=0.05 * BASE, fill=PAPER)
    # renglones
    for i in range(1, 6):
        y = y0 + h * (0.18 + i * 0.13)
        d.line((x0 + 0.05 * BASE, y, x1 - 0.05 * BASE, y), fill=RULE, width=int(0.008 * BASE))
    # margen rojo
    mx = x0 + 0.095 * BASE
    d.line((mx, y0 + 6, mx, y1 - 6), fill=MARGIN, width=int(0.012 * BASE))
    # tilde
    t = int(0.045 * BASE)
    cx, cy = x0 + w * 0.60, y0 + h * 0.52
    pts = [(cx - 0.115 * BASE, cy + 0.005 * BASE), (cx - 0.035 * BASE, cy + 0.085 * BASE), (cx + 0.125 * BASE, cy - 0.09 * BASE)]
    d.line(pts, fill=COBALT, width=t, joint='curve')
    for px, py in (pts[0], pts[2]):
        d.ellipse((px - t / 2, py - t / 2, px + t / 2, py + t / 2), fill=COBALT)
    return im


base = draw_base()
for name, size in (('icon-512.png', 512), ('icon-maskable-512.png', 512), ('icon-192.png', 192), ('apple-touch-icon.png', 180), ('favicon-32.png', 32)):
    base.resize((size, size), Image.LANCZOS).save(os.path.join(OUT, name))
print('íconos listos en', os.path.abspath(OUT), file=sys.stderr)
