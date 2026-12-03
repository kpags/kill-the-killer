"""Build transparent rank animations and room posters from the source GIFs."""

from argparse import ArgumentParser
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter, ImageSequence

from prepare_park_art import fill_cutouts


SOURCE = Path(__file__).resolve().parents[1] / "assets" / "animation" / "ranks"


def display_frame(source):
    frame = source.convert("RGBA")
    red, green, blue, alpha = frame.split()
    brightest = ImageChops.lighter(ImageChops.lighter(red, green), blue)
    ink = brightest.point(lambda value: 255 if value >= 12 else 0)

    # Smooth stray palette pixels, preserve enclosed black ink, and rebuild
    # the narrow contour with solid ink from where it met the black matte.
    ink = ink.filter(ImageFilter.MedianFilter(3))
    closed = ink.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.MinFilter(5))
    subject = fill_cutouts(closed).filter(ImageFilter.GaussianBlur(0.9))
    subject = subject.point(lambda value: 255 if value >= 128 else 0)
    matte = subject.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(0.9))
    matte = matte.point(lambda value: 255 if value >= 128 else 0)
    display = Image.new("RGBA", frame.size, (10, 11, 15, 255))
    display.paste(frame, mask=subject.filter(ImageFilter.MinFilter(3)))
    display.putalpha(ImageChops.darker(alpha, matte))
    return display


def gif_frame(frame):
    # Reserve an index for transparency so dark model pixels remain opaque.
    indexed = frame.convert("RGB").quantize(colors=255, dither=Image.Dither.NONE)
    indexed.putpalette((indexed.getpalette() + [0] * 768)[:768])
    indexed.paste(255, mask=ImageChops.invert(frame.getchannel("A")))
    return indexed


def build_rank(source, output):
    with Image.open(source) as image:
        durations = []
        frames = []
        loop = image.info.get("loop", 0)
        for frame in ImageSequence.Iterator(image):
            durations.append(frame.info["duration"])
            frames.append(display_frame(frame))

    frames[0].save(output / f"{source.stem}.webp", lossless=True)
    first, *rest = map(gif_frame, frames)
    first.save(
        output / source.name, save_all=True, append_images=rest, duration=durations,
        disposal=2, transparency=255, loop=loop, optimize=False,
    )


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", type=Path, default=SOURCE / "display")
    args = parser.parse_args()
    args.out_dir.mkdir(parents=True, exist_ok=True)
    for source in sorted(SOURCE.glob("*.gif")):
        build_rank(source, args.out_dir)
