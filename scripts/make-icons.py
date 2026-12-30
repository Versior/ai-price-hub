#!/usr/bin/env python3
"""Generate macOS .icns, Windows .ico, and docs/assets/icon.png from resources/icon_1024.png."""
import os
import shutil
import subprocess
import tempfile
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "resources", "icon_1024.png")

def main():
    im = Image.open(SRC).convert("RGBA")

    # 1. docs/assets/icon.png (256x256 crisp preview)
    docs_dir = os.path.join(ROOT, "docs", "assets")
    os.makedirs(docs_dir, exist_ok=True)
    im.resize((256, 256), Image.LANCZOS).save(os.path.join(docs_dir, "icon.png"), "PNG", optimize=True)

    # 2. Windows multi-size .ico (trim outer macOS padding slightly so Windows taskbar icon looks balanced)
    win_assets = os.path.join(ROOT, "desktop", "windows", "assets")
    os.makedirs(win_assets, exist_ok=True)
    # Crop 100px macOS margin down to ~44px margin (~91.4% fill, standard Windows 11 app icon scale)
    win_crop = im.crop((56, 56, 968, 968)).resize((512, 512), Image.LANCZOS)
    ico_path = os.path.join(win_assets, "app.ico")
    win_crop.save(
        ico_path,
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )

    # 3. macOS AppIcon.icns (copied to both resources/ and desktop/macos/resources/)
    mac_res = os.path.join(ROOT, "desktop", "macos", "resources")
    os.makedirs(mac_res, exist_ok=True)
    shutil.copy2(SRC, os.path.join(mac_res, "icon_1024.png"))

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
            (im if sz == 1024 else im.resize((sz, sz), Image.LANCZOS)).save(os.path.join(iconset, fname), "PNG")
        out_icns = os.path.join(ROOT, "resources", "AppIcon.icns")
        subprocess.run(["iconutil", "-c", "icns", iconset, "-o", out_icns], check=True)
        shutil.copy2(out_icns, os.path.join(mac_res, "AppIcon.icns"))
        shutil.rmtree(tmp)
        print(f"OK: icon.png, app.ico ({os.path.getsize(ico_path)}B), AppIcon.icns ({os.path.getsize(out_icns)}B)")
    else:
        print(f"OK: icon.png, app.ico ({os.path.getsize(ico_path)}B)")

if __name__ == "__main__":
    main()
