"""Draws the app icons (the crest: green circle, yellow ring, white "6").

Run from the repository root:  python tools/make-icons.py
Needs Pillow (pip install pillow). Writes icons/*.png.
After redrawing, run `npm test`: it tells you the new ASSETS_HASH for sw.js.
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

GREEN = (0x0E, 0x8A, 0x43, 255)
YELLOW = (0xF2, 0xC2, 0x00, 255)
WHITE = (255, 255, 255, 255)
SCALE = 4  # draw at 4x, then downscale with LANCZOS for smooth edges
OUT = Path(__file__).resolve().parent.parent / "icons"


def load_font(px):
    for path in ("C:/Windows/Fonts/ariblk.ttf", "C:/Windows/Fonts/arialbd.ttf"):
        try:
            return ImageFont.truetype(path, px)
        except OSError:
            pass
    try:
        return ImageFont.load_default(px)  # Pillow >= 10.1 has a scalable default font
    except TypeError:
        return ImageFont.load_default()


def draw_crest(draw, cx, cy, diameter):
    """Crest centred on (cx, cy): green disc, yellow ring about 7% of the size, white bold 6."""
    r = diameter / 2
    ring = diameter * 0.07
    draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=YELLOW)
    inner = r - ring
    draw.ellipse((cx - inner, cy - inner, cx + inner, cy + inner), fill=GREEN)
    font = load_font(int(diameter * 0.56))
    draw.text((cx, cy), "6", font=font, fill=WHITE, anchor="mm")


def make(size, background, crest_fraction):
    big = size * SCALE
    img = Image.new("RGBA", (big, big), background if background else (0, 0, 0, 0))
    draw_crest(ImageDraw.Draw(img), big / 2, big / 2, big * crest_fraction)
    return img.resize((size, size), Image.LANCZOS)


def main():
    OUT.mkdir(exist_ok=True)
    # "any" icons: transparent background, the crest fills the square
    make(192, None, 0.98).save(OUT / "icon-192.png", optimize=True)
    make(512, None, 0.98).save(OUT / "icon-512.png", optimize=True)
    # maskable: full-bleed green, crest inside the central 80% safe zone
    make(512, GREEN, 0.80).save(OUT / "icon-maskable-512.png", optimize=True)
    # apple-touch-icon: opaque (iOS fills transparency with black), crest about 86%
    make(180, GREEN, 0.86).convert("RGB").save(OUT / "apple-touch-icon.png", optimize=True)
    for p in sorted(OUT.glob("*.png")):
        with Image.open(p) as im:
            print(f"{p.name}: {im.size[0]}x{im.size[1]} {im.mode}")


if __name__ == "__main__":
    main()
