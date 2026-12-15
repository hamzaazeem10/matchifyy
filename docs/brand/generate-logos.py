"""Builds every Matchify logo file from docs/brand/matchify-emblem.png (the master).

Run from the repository root after changing the master:  python docs/brand/generate-logos.py
Needs Pillow (pip install pillow).
"""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
MASTER = ROOT / 'docs/brand/matchify-emblem.png'
WEB = ROOT / 'matchify-web/public'
MOBILE = ROOT / 'matchify-mobile/assets/images'

# The emblem's charcoal half disappears on dark backgrounds, so the dark-theme version draws it light.
CHARCOAL_ON_DARK = (236, 233, 227)


def trimmed() -> Image.Image:
    im = Image.open(MASTER).convert('RGBA')
    # Ignore the nearly invisible fringe pixels the export leaves around the canvas, or the emblem ends up off centre.
    solid = im.getchannel('A').point(lambda a: 255 if a > 60 else 0)
    return im.crop(solid.getbbox())


def is_charcoal(r: int, g: int, b: int) -> bool:
    return r < 140 and g < 140 and b < 140


def recolor(im: Image.Image, charcoal=None, everything=None) -> Image.Image:
    out = im.copy()
    px = out.load()
    for y in range(out.height):
        for x in range(out.width):
            r, g, b, a = px[x, y]
            if not a:
                continue
            if everything:
                px[x, y] = (*everything, a)
            elif charcoal and is_charcoal(r, g, b):
                px[x, y] = (*charcoal, a)
    return out


def square(im: Image.Image, size: int, fill: float, background=(0, 0, 0, 0)) -> Image.Image:
    """The emblem centred on a size x size canvas, its longer side taking `fill` of it."""
    scale = size * fill / max(im.size)
    mark = im.resize((round(im.width * scale), round(im.height * scale)), Image.LANCZOS)
    canvas = Image.new('RGBA', (size, size), background)
    canvas.alpha_composite(mark, ((size - mark.width) // 2, (size - mark.height) // 2))
    return canvas


def main() -> None:
    mark = trimmed()
    on_dark = recolor(mark, charcoal=CHARCOAL_ON_DARK)
    white = recolor(mark, everything=(255, 255, 255))

    # Website: the mark for light and dark surfaces, favicons, home-screen icon.
    (WEB / 'brand').mkdir(exist_ok=True)
    square(mark, 256, 1).save(WEB / 'brand/logo-mark.png', optimize=True)
    square(on_dark, 256, 1).save(WEB / 'brand/logo-mark-dark.png', optimize=True)
    square(mark, 64, 0.96).save(WEB / 'favicon.png', optimize=True)
    square(mark, 180, 0.78, (255, 255, 255, 255)).convert('RGB').save(WEB / 'apple-touch-icon.png', optimize=True)
    square(mark, 512, 0.78, (255, 255, 255, 255)).convert('RGB').save(WEB / 'brand/icon-512.png', optimize=True)

    # Android app (Expo): launcher icon, adaptive icon layers (inside the 66% safe zone), notification, splash.
    square(mark, 1024, 0.74, (255, 255, 255, 255)).save(MOBILE / 'icon.png', optimize=True)
    square(mark, 1024, 0.56).save(MOBILE / 'adaptive-foreground.png', optimize=True)
    square(white, 1024, 0.56).save(MOBILE / 'adaptive-monochrome.png', optimize=True)
    square(white, 96, 0.84).save(MOBILE / 'notification.png', optimize=True)
    square(mark, 512, 0.92).save(MOBILE / 'splash.png', optimize=True)
    square(on_dark, 512, 0.92).save(MOBILE / 'splash-dark.png', optimize=True)
    square(mark, 256, 1).save(MOBILE / 'logo-mark.png', optimize=True)
    square(on_dark, 256, 1).save(MOBILE / 'logo-mark-dark.png', optimize=True)
    print('Logos written.')


if __name__ == '__main__':
    main()
