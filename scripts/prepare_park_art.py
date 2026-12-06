"""Prepare frame atlases for the browser renderer from the supplied Park art.

Run with Python and Pillow when source art changes.
"""
import argparse
import json
from collections import deque
from pathlib import Path
from statistics import median_low

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps, ImageSequence

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "assets"
OUTPUT = ASSETS / "gameplay"
COLORS = ("blue", "green", "orange", "purple", "red", "yellow")
POSES = {
    "idle": (("idle.png",), 120),
    "walk": (("walk.gif",), 117),
    "sprint": (("sprint.gif",), 108),
    "sit": (("sit.gif",), 88),
    "dance": (("dance/one.gif", "dance/two.gif", "dance/three.gif"), 120),
    "talk": (("talking/one.gif", "talking/two.gif", "talking/three.gif"), 120),
    "phone-one": (("phone_surfing/one.gif",), 120),
    "phone-two": (("phone_surfing/two.gif",), 120),
    "phone-three": (("phone_surfing/three.gif",), 120),
    **{f"talk-{clip}": ((f"talking/{clip}.gif",), 120) for clip in ("one", "two", "three")},
    **{f"dance-{clip}": ((f"dance/{clip}.gif",), 120) for clip in ("one", "two", "three")},
    **{f"scream-{clip}": ((f"scream/{clip}.gif",), 120) for clip in ("one", "two", "three")},
    "consume": (("food/1_consume.gif",), 120),
    "drink": (("drink.gif",), 120),
    "blowgun": (("blowgun.gif",), 120),
    "pistol": (("pistol.gif",), 120),
    "head-hit": (("head_hit.gif",), 120),
    "face-hit": (("face_hit.gif",), 120),
    "throw": (("throw.gif",), 120),
    "kill": (("kill.gif",), 120),
    "stab": (("stab.gif",), 120),
    "bat-swing": (("bat_swing.gif",), 120),
    "punch": (("punch.gif",), 120),
    "death": (("death.gif",), 120),
    "pre-stun": (("pre-stun.gif",), 120),
    "stun": (("stun.gif",), 120),
    "bump-back": (("bump/back.gif",), 120),
    "bump-front": (("bump/front.gif",), 120),
}


def fill_cutouts(alpha):
    width, height = alpha.size
    outside = Image.new("L", (width + 2, height + 2))
    outside.paste(alpha.point(lambda value: 255 if value >= 128 else 0), (1, 1))
    ImageDraw.floodfill(outside, (0, 0), 128)
    holes = outside.crop((1, 1, width + 1, height + 1)).point(lambda value: 255 if value == 0 else 0)
    return ImageChops.lighter(alpha, holes)


def bat_swing_frame(frame):
    """Keep the model and bat while cutting away the source's dark glow."""
    frame = frame.convert("RGBA")
    frame.thumbnail((300, 320), Image.Resampling.LANCZOS)
    red, green, blue, alpha = frame.split()
    brightness = ImageChops.lighter(ImageChops.lighter(red, green), blue)
    ink = brightness.point(lambda value: 255 if value >= 105 else 0)
    ink = fill_cutouts(ink.filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.MinFilter(5)))
    matte = ink.filter(ImageFilter.GaussianBlur(0.6)).point(lambda value: 0 if value < 18 else value)
    frame.putalpha(ImageChops.darker(matte, alpha))
    return frame


def actor_frame(frame, preserve_details=False, consumable=False, blowgun=False, police_cap=False):
    """Isolate the saturated body and keep a dark outline around it."""
    frame = frame.convert("RGBA")
    frame.thumbnail((300, 320), Image.Resampling.LANCZOS)
    width, height = frame.size
    pixels = list(frame.getdata())
    minimum_light = 150 if consumable else 92
    visited = bytearray(
        int(4 < i % width < width - 5 and 4 < i // width < height - 5
            and alpha >= 120 and max(r, g, b) >= minimum_light and max(r, g, b) - min(r, g, b) >= 55)
        for i, (r, g, b, alpha) in enumerate(pixels)
    )
    core = bytearray(width * height)
    for index, marked in enumerate(visited):
        if not marked:
            continue
        visited[index] = 0
        connected = [index]
        remaining = deque(connected)
        while remaining:
            point = remaining.popleft()
            for neighbor in (point - width, point - 1, point + 1, point + width):
                if 0 <= neighbor < len(visited) and visited[neighbor]:
                    visited[neighbor] = 0
                    connected.append(neighbor)
                    remaining.append(neighbor)
        if len(connected) >= 32:
            for point in connected:
                core[point] = 255

    core = Image.frombytes("L", (width, height), bytes(core))
    if not core.getbbox():
        raise ValueError("No character found")
    if consumable:
        # Rebuild the ink from the bright body and prop to remove the glow around
        # the moving hand and keep open arm gaps transparent.
        details = Image.frombytes("L", frame.size, bytes(
            255 if max(r, g, b) >= minimum_light or (min(r, g, b) >= 90 and max(r, g, b) - min(r, g, b) < 55) else 0
            for r, g, b, _ in pixels
        ))
        core = ImageChops.lighter(core, ImageChops.multiply(details, core.filter(ImageFilter.MaxFilter(25))))
        ink = core.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.MinFilter(5)).filter(ImageFilter.MaxFilter(7))
        silhouette = Image.new("RGBA", frame.size, (15, 13, 19))
        silhouette.paste(frame, mask=core)
        silhouette.putalpha(ink.filter(ImageFilter.GaussianBlur(0.6)).point(lambda value: 0 if value < 18 else value))
        return silhouette
    if police_cap:
        # The neutral gray visor is too dark for the saturated mask. Keep it near the cap.
        _, top, _, bottom = core.getbbox()
        body_height = bottom - top
        brim_top = top + body_height // 10
        brim_bottom = top + body_height // 4
        detail_mask = Image.frombytes("L", frame.size, bytes(
            255 if (brim_top <= i // width < brim_bottom
                    and min(r, g, b) >= 32 and max(r, g, b) - min(r, g, b) <= 30) else 0
            for i, (r, g, b, _) in enumerate(pixels)
        ))
        core = ImageChops.lighter(core, ImageChops.multiply(detail_mask, core.filter(ImageFilter.MaxFilter(37))))
    elif preserve_details or blowgun:
        # Preserve small props and marks near the character while removing the background.
        detail = frame.convert("RGB").split()
        brightest = ImageChops.lighter(ImageChops.lighter(detail[0], detail[1]), detail[2])
        detail_mask = brightest.point(lambda value: 255 if value >= 48 else 0)
        if blowgun:
            # The dark barrel extends past the head. Keep detail there without restoring the body halo.
            left, top, right, bottom = core.getbbox()
            body_height = bottom - top
            head = core.crop((left, top, right, top + body_height // 8))
            barrel = (left + head.getbbox()[2], top + body_height // 4, width, top + body_height * 2 // 3)
            barrel_mask = Image.new("L", frame.size)
            barrel_mask.paste(detail_mask.crop(barrel), barrel[:2])
            detail_mask = barrel_mask
        core = ImageChops.lighter(core, ImageChops.multiply(detail_mask, core.filter(ImageFilter.MaxFilter(37))))
    # Close gaps from the dark ink inside the body before adding the outer outline.
    core = core.filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.MinFilter(9))
    outline = core.filter(ImageFilter.MaxFilter(9))
    if preserve_details:
        # Flood the outside so holes inside the model become solid and open gaps stay transparent.
        outline = fill_cutouts(outline)
    matte = outline.filter(ImageFilter.GaussianBlur(0.7))
    matte = matte.point(lambda value: 0 if value < 18 else value)
    frame.putalpha(ImageChops.darker(matte, frame.getchannel("A")))
    return frame


def atlas(name, frames, durations, *, lossless=True):
    width, height = frames[0].size
    columns = min(4, len(frames))
    rows = (len(frames) + columns - 1) // columns
    sheet = Image.new("RGBA", (columns * width, rows * height))
    for index, frame in enumerate(frames):
        sheet.paste(frame, (index % columns * width, index // columns * height))
    options = {"lossless": True} if lossless else {"quality": 88, "alpha_quality": 100}
    sheet.save(OUTPUT / f"{name}.webp", method=6, **options)
    return {"width": width, "height": height, "columns": columns, "durations": durations}


def pistol_flash(frames):
    for index, frame in enumerate(frames):
        flash = []
        for y in range(frame.height // 6, frame.height // 2):
            for x in range(frame.width * 3 // 4, frame.width):
                r, g, b, alpha = frame.getpixel((x, y))
                if r >= 180 and g >= 140 and b < 110 and alpha > 128:
                    flash.append((x, y))
        if flash:
            nozzle_x = min(x for x, _ in flash)
            base = [y for x, y in flash if x <= nozzle_x + 5]
            return index, nozzle_x, (min(base) + max(base)) / 2
    raise ValueError("No yellow muzzle flash found in the pistol animation")


def actor_atlas(color, pose, sources, body_height, source_dir=None):
    frames = []
    durations = []
    preserve_details = pose.startswith("phone-") or pose in {"pistol", "stab"}
    if color == "police":
        preserve_details = pose in {"death", "attack"}
    consumable = pose in {"consume", "drink"}
    bump = pose.startswith("bump-")
    for source in sources:
        with Image.open((source_dir or ASSETS / "stickmen" / color) / source) as image:
            for frame in ImageSequence.Iterator(image):
                duration = frame.info.get("duration", 100)
                durations.append(max(1 if pose in {"kill", "stab"} else 40, duration))
                if color == "police" and pose == "idle":
                    clean_frame = frame.convert("RGBA")
                    clean_frame.thumbnail((300, 320), Image.Resampling.LANCZOS)
                    frames.append(clean_frame)
                elif pose == "bat-swing":
                    frames.append(bat_swing_frame(frame))
                else:
                    frames.append(actor_frame(
                        frame, preserve_details=preserve_details, consumable=consumable,
                        blowgun=pose == "blowgun", police_cap=color == "police" and pose == "walk",
                    ))
    bounds = [frame.getchannel("A").getbbox() for frame in frames]
    original_bounds = bounds
    flash = pistol_flash(frames) if pose == "pistol" else None
    muzzle = None
    combat = pose in {"kill", "stab", "bat-swing", "pistol", "punch", "death", "pre-stun", "stun", "throw", "attack"}
    fixed_crop = combat or consumable or pose in {"phone-one", "blowgun", "head-hit", "face-hit"}
    if fixed_crop:
        # A common crop preserves the sprite's origin across frames.
        # Phone One stands still. Its usual foot row excludes stray pixels under the shoes.
        bottoms = [b[3] for b in bounds]
        bottom = median_low(bottoms) if pose == "phone-one" else max(bottoms)
        crop = (min(b[0] for b in bounds), min(b[1] for b in bounds),
                max(b[2] for b in bounds), bottom)
        anchor_x = (bounds[0][0] + bounds[0][2]) / 2
        reach = max(anchor_x - crop[0], crop[2] - anchor_x)
        scale = min(body_height / (crop[3] - crop[1]), 76 / reach)
        bounds = [crop] * len(frames)
    else:
        anchor_x = None
        core_height = max(bottom - top for _, top, _, bottom in bounds)
        scale = body_height / core_height
    if bump:
        floor = bounds[0][3]
        scale = min(scale, 156 / max(right - left for left, _, right, _ in bounds))
    result = []
    for index, (frame, (left, top, right, bottom), original) in enumerate(zip(frames, bounds, original_bounds)):
        model = frame.crop((left, top, right, bottom))
        model = model.resize(
            (round(model.width * scale), round(model.height * scale)), Image.Resampling.LANCZOS
        )
        if preserve_details:
            model.putalpha(fill_cutouts(model.getchannel("A")))
        if model.width > 156 or model.height > 132:
            raise ValueError(f"{color}/{pose} exceeds the gameplay frame")
        cell = Image.new("RGBA", (160, 136))
        left_offset = round(80 - (anchor_x - left) * scale) if fixed_crop else (160 - model.width) // 2
        # Keep the lowest body pixel on the ground, including the fallen corpse.
        ground_offset = round((bottom - original[3]) * scale) if combat else 0
        # The middle fall frames are airborne. The landing and hold sit at foot height.
        if bump and 2 <= index <= 4:
            ground_offset = min(0, round((bottom - floor) * scale))
        cell.paste(model, (left_offset, 132 - model.height + ground_offset))
        if flash and index == flash[0]:
            _, x, y = flash
            muzzle = [round(left_offset - 80 + (x - left) * scale, 2),
                      round(ground_offset - model.height + (y - top) * scale, 2)]
        result.append(cell)
    metadata = atlas(f"{color}-{pose}", result, durations)
    if flash:
        metadata.update(muzzle=muzzle, shotAt=sum(durations[:flash[0]]))
    return metadata


def scene_atlas(folder, name):
    with Image.open(folder / "template.gif") as image:
        size = image.size
        guide_path = folder / "guides.png"
        if guide_path.is_file():
            with Image.open(guide_path) as guide:
                size = guide.size
        durations = []
        frames = []
        for frame in ImageSequence.Iterator(image):
            durations.append(max(40, frame.info.get("duration", 100)))
            frame = frame.convert("RGBA")
            frames.append(frame if frame.size == size else frame.resize(size, Image.Resampling.LANCZOS))
    return atlas(name, frames, durations, lossless=False)


def vehicle_atlases():
    metadata = {}
    for path in sorted((ASSETS / "maps" / "city" / "vehicles").glob("*.gif")):
        frames = []
        durations = []
        with Image.open(path) as image:
            for source in ImageSequence.Iterator(image):
                durations.append(source.info.get("duration", 100))
                frame = source.convert("RGBA")
                frame.thumbnail((360, 360), Image.Resampling.LANCZOS)
                red, green, blue, alpha = frame.split()
                brightness = ImageChops.lighter(ImageChops.lighter(red, green), blue)
                # Remove the connected black backdrop while keeping dark parts of the car.
                mask = ImageOps.expand(brightness.point(lambda value: 0 if value < 24 else 255), border=1)
                ImageDraw.floodfill(mask, (0, 0), 128)
                mask = mask.crop((1, 1, frame.width + 1, frame.height + 1))
                frame.putalpha(ImageChops.darker(alpha, mask.point(lambda value: 0 if value == 128 else 255)))
                frames.append(frame)
        bounds = [frame.getbbox() for frame in frames]
        crop = (min(box[0] for box in bounds), min(box[1] for box in bounds),
                max(box[2] for box in bounds), max(box[3] for box in bounds))
        name = f"vehicle-{path.stem}"
        metadata[name] = atlas(name, [frame.crop(crop) for frame in frames], durations)
    return metadata


def smoke_atlases(item="smoke", tint=(237, 236, 238)):
    source = ASSETS / "images" / "inventory" / "utilities" / "gif"
    for index, phase in enumerate(("start", "hold", "end"), start=1):
        frames = []
        durations = []
        with Image.open(source / f"{item}_used_{index}.gif") as image:
            for frame in ImageSequence.Iterator(image):
                durations.append(20 if phase == "start" else frame.info.get("duration", 100))
                # Remove the sprite-sheet border and use brightness as opacity for the black background.
                brightness = frame.convert("RGB").getchannel("G") if item == "tear_gas" else frame.convert("L")
                light = brightness.crop((3, 3, image.width - 3, image.height - 3))
                light = light.resize((256, 256), Image.Resampling.LANCZOS)
                cloud = Image.new("RGBA", light.size, tint)
                cloud.putalpha(light.point(lambda value: min(255, max(0, round((value - 7) * 1.12)))))
                frames.append(cloud)
        name = f"{item}-{phase}"
        yield name, atlas(name, frames, durations)


def flashbang_atlas():
    source = ASSETS / "images" / "inventory" / "utilities" / "gif" / "flashbang_used.gif"
    frames = []
    durations = []
    with Image.open(source) as image:
        for frame in ImageSequence.Iterator(image):
            durations.append(frame.info.get("duration", 50))
            light = ImageOps.fit(frame.convert("L"), (128, 128), Image.Resampling.LANCZOS)
            flash = Image.new("RGBA", light.size, (255, 255, 255))
            flash.putalpha(light.point(lambda value: max(0, value - 4)))
            frames.append(flash)
    return atlas("flashbang-used", frames, durations)


def stab_impact_atlas():
    source = ASSETS / "animation" / "killed" / "stab.gif"
    frames = []
    durations = []
    with Image.open(source) as image:
        for frame in ImageSequence.Iterator(image):
            durations.append(frame.info.get("duration", 70))
            impact = frame.convert("RGBA")
            ink = impact.getchannel("R").point(lambda value: min(255, max(0, (value - 8) * 3)))
            impact.putalpha(ink)
            frames.append(impact)
    bounds = [frame.getchannel("A").getbbox() for frame in frames]
    bounds = [bound for bound in bounds if bound is not None]
    crop = (min(b[0] for b in bounds), min(b[1] for b in bounds), max(b[2] for b in bounds), max(b[3] for b in bounds))
    frames = [ImageOps.contain(frame.crop(crop), (128, 128), Image.Resampling.LANCZOS) for frame in frames]
    return atlas("knife-hand-impact", frames, durations)


def rock_atlas():
    source = ASSETS / "images" / "inventory" / "utilities" / "gif" / "rock_used.gif"
    frames = []
    durations = []
    with Image.open(source) as image:
        for frame in ImageSequence.Iterator(image):
            durations.append(frame.info.get("duration", 30))
            rock = frame.convert("RGBA").crop((4, 4, image.width - 4, image.height - 4))
            rock = rock.resize((128, 128), Image.Resampling.LANCZOS)
            mask = rock.convert("L").point(lambda value: 255 if value > 28 else 0)
            rock.putalpha(fill_cutouts(mask).filter(ImageFilter.GaussianBlur(0.45)))
            frames.append(rock)
    return atlas("rock-projectile", frames, durations)


def spear_atlas():
    source = ASSETS / "images" / "inventory" / "attack" / "gif" / "throwing_spear_used.gif"
    frames = []
    with Image.open(source) as image:
        for frame in ImageSequence.Iterator(image):
            spear = frame.convert("RGBA").crop((4, 4, image.width - 4, image.height - 4))
            spear.thumbnail((144, 144), Image.Resampling.LANCZOS)
            red, green, blue, _ = spear.split()
            light = ImageChops.lighter(red, ImageChops.lighter(green, blue))
            spear.putalpha(light.point(lambda value: min(255, max(0, (value - 12) * 4))))
            frames.append(spear)
    tips = []
    for frame in frames:
        visible = frame.getchannel("A").point(lambda alpha: 255 if alpha >= 128 else 0)
        tip_x = visible.getbbox()[2] - 1
        edge = visible.crop((tip_x - 2, 0, tip_x + 1, frame.height)).getbbox()
        tips.append([tip_x, (edge[1] + edge[3] - 1) / 2])
    metadata = atlas("spear-projectile", frames, [20] * len(frames))
    return {**metadata, "tips": tips}


def starter_atlases(metadata):
    """Extract first frames without changing the runtime atlas cell dimensions."""
    output = OUTPUT / "starter"
    output.mkdir(exist_ok=True)
    for name, spec in metadata.items():
        scene = name[0].isdigit() or name.startswith("city-")
        hazard = name.startswith(("vehicle-", "police-"))
        pose = any(name in (f"{color}-sit", f"{color}-sprint") for color in COLORS)
        if not scene and (not (hazard or pose) or len(spec["durations"]) == 1):
            continue
        with Image.open(OUTPUT / f"{name}.webp") as source:
            frame = source.crop((0, 0, spec["width"], spec["height"])).convert("RGBA")
            options = {"quality": 72, "alpha_quality": 100} if scene else {"lossless": True}
            frame.save(output / f"{name}-starter.webp", method=6, **options)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--poses", nargs="+", choices=POSES, help="Update only these actor poses in existing atlases")
    parser.add_argument("--smoke", action="store_true", help="Update the smoke atlases in the existing manifest")
    parser.add_argument("--rock", action="store_true", help="Update the rock projectile atlas in the existing manifest")
    parser.add_argument("--spear", action="store_true", help="Update the spear projectile atlas in the existing manifest")
    parser.add_argument("--utility-effects", action="store_true", help="Update Tear Gas and Flashbang in the existing manifest")
    parser.add_argument("--stab-impact", action="store_true", help="Update the stab hand effect in the existing manifest")
    parser.add_argument("--map", choices=("park", "city"), help="Update the selected map scene atlases")
    parser.add_argument("--vehicles", action="store_true", help="Update the City vehicle atlases")
    parser.add_argument("--police", action="store_true", help="Update the City police actor atlases")
    parser.add_argument("--starter", action="store_true", help="Extract starter images from the existing WebP atlases")
    args = parser.parse_args()
    OUTPUT.mkdir(exist_ok=True)
    if args.starter:
        starter_atlases(json.loads((OUTPUT / "atlases.json").read_text(encoding="utf-8")))
        return
    incremental = (args.poses or args.smoke or args.rock or args.spear or args.utility_effects
                   or args.stab_impact or args.map or args.vehicles or args.police)
    metadata = json.loads((OUTPUT / "atlases.json").read_text(encoding="utf-8")) if incremental else {}
    scene_maps = [args.map] if args.map else []
    if not incremental:
        scene_maps = ["park", "city"]
    for map_id in scene_maps:
        for folder in sorted((ASSETS / "maps" / map_id).iterdir()):
            if not (folder / "template.gif").is_file():
                continue
            name = folder.name if map_id == "park" else f"{map_id}-{folder.name}"
            metadata[name] = scene_atlas(folder, name)
    for color in COLORS:
        for pose, (sources, body_height) in POSES.items():
            if incremental and pose not in (args.poses or ()):
                continue
            metadata[f"{color}-{pose}"] = actor_atlas(color, pose, sources, body_height)
    if args.vehicles or not incremental:
        metadata.update(vehicle_atlases())
    if args.police or not incremental:
        source_dir = ASSETS / "maps" / "city" / "police"
        for pose, source, height in (("idle", "idle.png", 120), ("walk", "walk.gif", 114),
                                     ("sprint", "sprint.gif", 108), ("attack", "attack.gif", 120),
                                     ("death", "death.gif", 120)):
            metadata[f"police-{pose}"] = actor_atlas("police", pose, (source,), height, source_dir)
    if args.smoke or not incremental:
        metadata.update(smoke_atlases())
    if args.rock or not incremental:
        metadata["rock-projectile"] = rock_atlas()
    if args.spear or not incremental:
        metadata["spear-projectile"] = spear_atlas()
    if args.utility_effects or not incremental:
        metadata.update(smoke_atlases("tear_gas", (123, 253, 51)))
        metadata["flashbang-used"] = flashbang_atlas()
    if args.stab_impact or not incremental:
        metadata["knife-hand-impact"] = stab_impact_atlas()
    (OUTPUT / "atlases.json").write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
    if not incremental or args.map or args.poses or args.vehicles or args.police:
        starter_atlases(metadata)


if __name__ == "__main__":
    main()
