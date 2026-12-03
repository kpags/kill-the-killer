"""Build transparent rank animations and room posters from the source GIFs."""

from argparse import ArgumentParser
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageSequence


SOURCE = Path(__file__).resolve().parents[1] / "assets" / "animation" / "ranks"
ENCLOSED_GAPS = {
    "human_removal_associate": (0, 125, 170, 290),
    "unpaid_intern": (0, 126, 166, 245),
}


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


def display_frame(source, gap):
    frame = source.convert("RGBA")
    red, green, blue, alpha = frame.split()
    minimum_channel = ImageChops.darker(ImageChops.darker(red, green), blue)
    background = minimum_channel.point(lambda value: 255 if value >= 200 else 0)
    width, height = frame.size
    exterior = Image.new("L", (width + 2, height + 2), 255)
    exterior.paste(background, (1, 1))
    # Removing only edge-connected white keeps highlights inside the model.
    ImageDraw.floodfill(exterior, (0, 0), 128)
    mask = exterior.crop((1, 1, width + 1, height + 1))
    matte = mask.point(lambda value: 0 if value == 128 else 255)
    if gap:
        # In these poses the limbs can close around a patch of the background.
        enclosed = mask.crop(gap).point(lambda value: 255 if value == 255 else 0)
        matte.paste(0, gap, enclosed)
    matte = remove_edge_fragments(matte)
    frame.putalpha(ImageChops.darker(alpha, matte))
    return frame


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
        for frame in ImageSequence.Iterator(image):
            durations.append(frame.info["duration"])
            frames.append(display_frame(frame, ENCLOSED_GAPS.get(source.stem)))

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
