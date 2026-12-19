"""Generates the synthetic poster/backdrop artwork for the demo catalogue (deterministic, offline).

Reads titles/genres from apps/api/prisma/seed-data.ts and writes JPEGs to apps/web/public/posters/.
Run: python3 scripts/generate_posters.py   (needs Pillow and the Anton font, OFL-licensed)
"""
import hashlib
import math
import re
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "apps/web/public/posters"
OUT.mkdir(parents=True, exist_ok=True)
FONT_PATHS = ["/usr/share/fonts/truetype/anton/Anton-Regular.ttf"] + [str(p) for p in Path("/usr/share/fonts").rglob("Anton*.ttf")]
FONT = next((p for p in FONT_PATHS if Path(p).exists()), None) or sys.exit("Anton font not found")
SMALL = next((str(p) for p in Path("/usr/share/fonts").rglob("DejaVuSans-Bold.ttf")), FONT)

PALETTES = {
    "Action": ((255, 94, 58), (40, 8, 12)), "Drama": ((176, 132, 255), (18, 10, 38)), "Comedy": ((255, 206, 64), (60, 24, 4)),
    "Sci-Fi": ((64, 224, 255), (6, 12, 40)), "Thriller": ((220, 40, 60), (10, 6, 10)), "Romance": ((255, 120, 170), (40, 8, 26)),
    "Animation": ((120, 255, 160), (10, 40, 60)), "Crime": ((240, 180, 90), (16, 12, 10)), "Adventure": ((255, 160, 60), (14, 34, 40)),
    "Nature": ((120, 220, 120), (6, 30, 24)),
}
rows = re.findall(r'\["([^"]+)", (\d{4}), \d+, "[^"]+", \[([^\]]*)\]', (ROOT / "apps/api/prisma/seed-data.ts").read_text())
rows.append(("Untitled Heist Project", "2026", '"Crime"'))
slug = lambda s: re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def art(title: str, year: str, genres: list[str], w: int, h: int) -> Image.Image:
    seed = int(hashlib.sha256(title.encode()).hexdigest(), 16)
    rnd = lambda i: ((seed >> (i * 7)) & 0xFFFF) / 0xFFFF
    light, dark = PALETTES.get(genres[0], ((200, 200, 220), (12, 12, 20)))
    accent = PALETTES.get(genres[-1], (light, dark))[0]
    # vertical gradient, drawn at quarter size then upscaled (cheap and smooth)
    sw, sh = w // 4, h // 4
    bg = Image.new("RGB", (sw, sh))
    px = bg.load()
    cx, cy = rnd(1) * sw, (0.25 + rnd(2) * 0.4) * sh
    for y in range(sh):
        for x in range(sw):
            d = min(1.0, math.hypot(x - cx, y - cy) / (0.9 * max(sw, sh)))
            t = d ** 0.8
            px[x, y] = tuple(int(light[i] * (1 - t) * 0.85 + dark[i] * t) for i in range(3))
    glow = Image.new("RGB", (sw, sh), (0, 0, 0))
    gd = ImageDraw.Draw(glow)
    for i in range(6):  # bokeh orbs
        r = (0.05 + rnd(10 + i) * 0.18) * sw
        x, y = rnd(20 + i) * sw, rnd(30 + i) * sh * 0.7
        gd.ellipse([x - r, y - r, x + r, y + r], fill=tuple(int(c * 0.55) for c in (accent if i % 2 else light)))
    bg = Image.blend(bg, glow.filter(ImageFilter.GaussianBlur(sw / 18)), 0.35)
    img = bg.resize((w, h), Image.BICUBIC)
    d = ImageDraw.Draw(img)
    # horizon silhouette (mountains/city) varies per title
    base = h * (0.62 + rnd(3) * 0.08)
    pts = [(0, h)]
    steps = 14
    for i in range(steps + 1):
        x = i * w / steps
        y = base - (math.sin(i * (0.8 + rnd(4)) + rnd(5) * 6) * 0.5 + 0.5) * h * (0.06 + rnd(6) * 0.1)
        pts.append((x, y))
    pts.append((w, h))
    d.polygon(pts, fill=tuple(int(c * 0.35) for c in dark))
    # vignette + bottom fade for legibility
    shade = Image.new("L", (w, h), 0)
    sd = ImageDraw.Draw(shade)
    for i in range(h // 2):
        sd.line([(0, h - i), (w, h - i)], fill=int(235 * (1 - i / (h / 2)) ** 1.6))
    img = Image.composite(Image.new("RGB", (w, h), (6, 6, 10)), img, shade)
    d = ImageDraw.Draw(img)
    # title, wrapped to fit
    words, lines, size = title.upper().split(), [], int(w * (0.17 if w < h else 0.085))
    font = ImageFont.truetype(FONT, size)
    cur = ""
    for wd in words:
        trial = (cur + " " + wd).strip()
        if d.textlength(trial, font=font) > w * 0.86 and cur:
            lines.append(cur); cur = wd
        else:
            cur = trial
    lines.append(cur)
    y = h * (0.80 if w < h else 0.70) - len(lines) * size * 1.02
    for ln in lines:
        tw = d.textlength(ln, font=font)
        x = (w - tw) / 2 if w < h else w * 0.06
        d.text((x + 3, y + 3), ln, font=font, fill=(0, 0, 0))
        d.text((x, y), ln, font=font, fill=(250, 248, 245))
        y += size * 1.02
    small = ImageFont.truetype(SMALL, max(11, int(w * (0.032 if w < h else 0.016))))
    tag = f"{' · '.join(g.upper() for g in genres)}   {year}"
    tw = d.textlength(tag, font=small)
    d.text(((w - tw) / 2 if w < h else w * 0.06, y + size * 0.25), tag, font=small, fill=accent)
    d.rectangle([0, 0, w, 4], fill=light)
    return img


for title, year, gs in rows:
    genres = re.findall(r'"([^"]+)"', gs)
    s = slug(title)
    art(title, year, genres, 400, 600).save(OUT / f"{s}.jpg", quality=84)
    art(title, year, genres, 1280, 720).save(OUT / f"{s}-wide.jpg", quality=80)
print(f"wrote {len(rows) * 2} images to {OUT}")
