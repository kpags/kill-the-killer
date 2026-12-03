"""Build transparent rank animations and room posters from the source GIFs."""

from argparse import ArgumentParser
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageSequence

from prepare_park_art import fill_cutouts


SOURCE = Path(__file__).resolve().parents[1] / "assets" / "animation" / "ranks"


def remove_edge_fragments(mask):
    """Remove thin, disconnected strips left by neighboring sprite cells."""
    width, height = mask.size
    remaining = mask.copy()
    border = [(x, y) for x in range(width) for y in (0, height - 1)]
    border.extend((x, y) for y in range(1, height - 1) for x in (0, width - 1))

    for point in border:
        if remaining.getpixel(point) != 255:
            continue
        ImageDraw.floodfill(remaining, point, 128)
        component = remaining.point(lambda value: 255 if value == 128 else 0)
        left, top, right, bottom = component.getbbox()
        vertical_strip = (left == 0 or right == width) and right - left <= 4
        horizontal_strip = (top == 0 or bottom == height) and bottom - top <= 4
        if vertical_strip or horizontal_strip:
            mask.paste(0, mask=component)
        remaining.paste(0, mask=component)
    return mask


def display_frame(source):
    frame = source.convert("RGBA")
    red, green, blue, alpha = frame.split()
    brightest = ImageChops.lighter(ImageChops.lighter(red, green), blue)
    ink = brightest.point(lambda value: 255 if value >= 4 else 0)

    # The GIF matte is pure black. Include the near-black ink, then bridge
    # narrow breaks where the outline and matte share the same palette color.
    ink = ink.filter(ImageFilter.MedianFilter(3))
    closed = ink.filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.MinFilter(9))
    subject = fill_cutouts(closed).filter(ImageFilter.GaussianBlur(2))
    subject = subject.point(lambda value: 255 if value >= 128 else 0)
    subject = remove_edge_fragments(subject)
    matte = subject.filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.GaussianBlur(2))
    matte = matte.point(lambda value: 255 if value >= 128 else 0)
    matte = matte.filter(ImageFilter.GaussianBlur(0.65))
    matte = matte.point(lambda value: 0 if value < 8 else 255 if value > 247 else value)
    colors = Image.new("RGB", frame.size, (10, 11, 15))
    colors.paste(frame.convert("RGB"), mask=subject.filter(ImageFilter.MinFilter(3)))

    # Despeckle color only at the rim. Keep the original detail deeper
    # inside the silhouette, and keep opacity independent of color.
    display = colors.filter(ImageFilter.MedianFilter(5))
    display.paste(colors, mask=matte.filter(ImageFilter.MinFilter(9)))
    display.putalpha(ImageChops.darker(alpha, matte))
    return display


def gif_frame(frame):
    # Reserve an index for transparency so dark model pixels remain opaque.
    indexed = frame.convert("RGB").quantize(colors=255, dither=Image.Dither.NONE)
    indexed.putpalette((indexed.getpalette() + [0] * 768)[:768])
    transparent = frame.getchannel("A").point(lambda value: 255 if value < 128 else 0)
    indexed.paste(255, mask=transparent)
    return indexed


def build_rank(source, output):
    with Image.open(source) as image:
        durations = []
        frames = []
        loop = image.info.get("loop", 0)
        ground_edge = None
        for index, frame in enumerate(ImageSequence.Iterator(image)):
            durations.append(frame.info["duration"])
            if source.stem == "human_removal_associate":
                # The ground is stationary. Use its clean first-frame edge
                # where a neighboring sprite cell bleeds into the bottom rows.
                edge_top = image.height - 16
                if index == 0:
                    ground_edge = frame.convert("RGBA").crop((0, edge_top, image.width, image.height))
                elif index in (10, 12, 13, 14, 15):
                    frame = frame.convert("RGBA")
                    frame.paste(ground_edge, (0, edge_top))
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
