"""Build the WebP images used by the match HUD and lobby from the original PNGs."""

from pathlib import Path

from PIL import Image

ASSETS = Path(__file__).resolve().parents[1] / "assets"


def convert(path, max_edge=None):
    with Image.open(path) as source:
        image = source.convert("RGBA")
    if max_edge:
        image.thumbnail((max_edge, max_edge), Image.Resampling.LANCZOS)
    image.save(path.with_suffix(".webp"), quality=88, alpha_quality=100, method=6)


def main():
    for cue in ("killed", "busted", "stunned"):
        convert(ASSETS / "animation" / cue / "sprite_sheet.png")
    for pattern, max_edge in (
        ("images/controls/mobile/*.png", 160),
        ("images/perks/*.png", 256),
        ("maps/*/thumbnail.png", 512),
    ):
        for path in sorted(ASSETS.glob(pattern)):
            convert(path, max_edge)


if __name__ == "__main__":
    main()
