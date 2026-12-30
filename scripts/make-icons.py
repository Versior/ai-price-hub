#!/usr/bin/env python3
"""Generate macOS HIG 824x824 squircle .icns, Windows .ico, Tauri PNGs, UI asset & docs preview
from full-bleed square artwork `resources/icon_raw.png`.
"""
import math
import os
import shutil
import subprocess
import tempfile
from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, "resources", "icon_raw.png")
OUT_1024 = os.path.join(ROOT, "resources", "icon_1024.png")
TAURI_ICONS = os.path.join(ROOT, "src-tauri", "icons")
DOCS_ICON = os.path.join(ROOT, "docs", "assets", "icon-v4.png")
UI_ICON = os.path.join(ROOT, "ui", "src", "assets", "app-icon.png")


def make_squircle_mask(size: int, n: float = 5.0, scale: int = 4) -> Image.Image:
    """Create an anti-aliased Apple-style superellipse (squircle) L-mode mask."""
    hi = size * scale
    half = (hi - 1) / 2.0
    # Compute smooth superellipse polygon with dense angular sampling
    steps = 720
    pts = []
    for i in range(steps):
        theta = (2.0 * math.pi * i) / steps
        ct = math.cos(theta)
        st = math.sin(theta)
        x = math.copysign(abs(ct) ** (2.0 / n), ct)
        y = math.copysign(abs(st) ** (2.0 / n), st)
        pts.append((half + x * half, half + y * half))
    mask_hi = Image.new("L", (hi, hi), 0)
    draw = ImageDraw.Draw(mask_hi)
    draw.polygon(pts, fill=255)
    return mask_hi.resize((size, size), Image.LANCZOS)


def compose_macos_icon(raw_im: Image.Image) -> Image.Image:
    """Compose a 1024x1024 macOS HIG icon: 824x824 squircle centered with subtle highlight & drop shadow."""
    canvas_sz = 1024
    inner_sz = 824  # Exact Apple HIG macOS icon tile size (80.47%)
    offset = (canvas_sz - inner_sz) // 2  # 100px each side

    tile = raw_im.convert("RGBA").resize((inner_sz, inner_sz), Image.LANCZOS)
    mask = make_squircle_mask(inner_sz, n=4.8, scale=4)

    # Subtle 1.5px inner rim highlight for crisp macOS Sequoia glass edge
    inner_mask = make_squircle_mask(inner_sz - 4, n=4.8, scale=4)
    inner_padded = Image.new("L", (inner_sz, inner_sz), 0)
    inner_padded.paste(inner_mask, (2, 2))
    rim_mask = ImageChops.subtract(mask, inner_padded)
    rim_layer = Image.new("RGBA", (inner_sz, inner_sz), (255, 255, 255, 42))
    rim_layer.putalpha(ImageChops.multiply(rim_mask, Image.new("L", (inner_sz, inner_sz), 42)))

    tile_masked = Image.new("RGBA", (inner_sz, inner_sz), (0, 0, 0, 0))
    tile_masked.paste(tile, (0, 0), mask)
    tile_masked = Image.alpha_composite(tile_masked, rim_layer)

    # Soft macOS drop shadow inside 1024x1024 canvas
    shadow_alpha = Image.new("L", (canvas_sz, canvas_sz), 0)
    shadow_alpha.paste(mask, (offset, offset + 12))
    shadow_alpha = shadow_alpha.filter(ImageFilter.GaussianBlur(radius=18))
    shadow_alpha = shadow_alpha.point(lambda p: int(p * 0.28))
    shadow = Image.new("RGBA", (canvas_sz, canvas_sz), (0, 12, 12, 255))
    shadow.putalpha(shadow_alpha)

    out = Image.new("RGBA", (canvas_sz, canvas_sz), (0, 0, 0, 0))
    out = Image.alpha_composite(out, shadow)
    fg = Image.new("RGBA", (canvas_sz, canvas_sz), (0, 0, 0, 0))
    fg.paste(tile_masked, (offset, offset), mask)
    return Image.alpha_composite(out, fg)


def compose_windows_icon(raw_im: Image.Image) -> Image.Image:
    """Compose a balanced 512x512 Windows 11 icon (~92% fill squircle)."""
    canvas_sz = 512
    inner_sz = 472
    offset = (canvas_sz - inner_sz) // 2
    tile = raw_im.convert("RGBA").resize((inner_sz, inner_sz), Image.LANCZOS)
    mask = make_squircle_mask(inner_sz, n=4.8, scale=4)
    out = Image.new("RGBA", (canvas_sz, canvas_sz), (0, 0, 0, 0))
    out.paste(tile, (offset, offset), mask)
    return out


def main():
    if not os.path.exists(RAW):
        raise SystemExit(f"Missing source artwork: {RAW}")

    raw_im = Image.open(RAW).convert("RGBA")
    mac_1024 = compose_macos_icon(raw_im)
    win_512 = compose_windows_icon(raw_im)

    os.makedirs(os.path.dirname(OUT_1024), exist_ok=True)
    os.makedirs(TAURI_ICONS, exist_ok=True)
    os.makedirs(os.path.dirname(DOCS_ICON), exist_ok=True)
    os.makedirs(os.path.dirname(UI_ICON), exist_ok=True)

    # 1. Master 1024x1024 PNGs
    mac_1024.save(OUT_1024, "PNG", optimize=True)
    mac_1024.save(os.path.join(TAURI_ICONS, "icon.png"), "PNG", optimize=True)

    # 2. Tauri PNG sizes
    for name, sz in [("32x32.png", 32), ("128x128.png", 128), ("128x128@2x.png", 256)]:
        mac_1024.resize((sz, sz), Image.LANCZOS).save(
            os.path.join(TAURI_ICONS, name), "PNG", optimize=True
        )

    # 3. Docs & UI in-app brand icon
    mac_1024.resize((256, 256), Image.LANCZOS).save(DOCS_ICON, "PNG", optimize=True)
    win_512.resize((128, 128), Image.LANCZOS).save(UI_ICON, "PNG", optimize=True)

    # 4. Windows multi-size ICO
    ico_path = os.path.join(TAURI_ICONS, "icon.ico")
    win_512.save(
        ico_path,
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )

    # 5. macOS ICNS via iconutil
    if shutil.which("iconutil"):
        tmp = tempfile.mkdtemp(prefix="hub_icns_")
        iconset = os.path.join(tmp, "AppIcon.iconset")
        os.makedirs(iconset)
        for fname, sz in [
            ("icon_16x16.png", 16), ("icon_16x16@2x.png", 32),
            ("icon_32x32.png", 32), ("icon_32x32@2x.png", 64),
            ("icon_128x128.png", 128), ("icon_128x128@2x.png", 256),
            ("icon_256x256.png", 256), ("icon_256x256@2x.png", 512),
            ("icon_512x512.png", 512), ("icon_512x512@2x.png", 1024),
        ]:
            (mac_1024 if sz == 1024 else mac_1024.resize((sz, sz), Image.LANCZOS)).save(
                os.path.join(iconset, fname), "PNG"
            )
        out_icns = os.path.join(TAURI_ICONS, "icon.icns")
        subprocess.run(["iconutil", "-c", "icns", iconset, "-o", out_icns], check=True)
        shutil.rmtree(tmp)
        print(
            f"OK: icon.icns ({os.path.getsize(out_icns)}B), icon.ico ({os.path.getsize(ico_path)}B), "
            f"icon.png, docs/assets/icon.png, ui/src/assets/app-icon.png"
        )
    else:
        print(f"OK: icon.ico ({os.path.getsize(ico_path)}B), PNGs generated (no iconutil)")


if __name__ == "__main__":
    main()
