"""Rebuild the subset woff2 files and copy the OFL texts. Run with fonttools+brotli:
    python subset.py <work-dir>
Sources are downloaded into <work-dir> and checked against pinned hashes."""

import hashlib
import io
import shutil
import sys
import urllib.parse
import urllib.request
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

COMMIT = "5026800714d07231937d92eb4cceabf06e05d74e"
BASE = f"https://raw.githubusercontent.com/google/fonts/{COMMIT}/ofl"
OUT = Path(__file__).resolve().parent

# Keep in step with the unicode-range in styles/fonts.css.
UNICODES = (
    list(range(0x20, 0x7F))
    + list(range(0xA0, 0x100))
    + [0x13F, 0x140, 0x2013, 0x2014, 0x2018, 0x2019, 0x201C, 0x201D, 0x2026, 0x20AC]
)
# Catalan and Spanish letters and punctuation, and typographic quotes and dashes: each output's
# cmap must have them.
REQUIRED = "ñçĿŀ·¿¡‘’“”–—…"
FEATURES = ["kern", "liga", "tnum", "ccmp", "locl", "mark", "mkmk"]

# opsz is pinned: the 16 optical size reads well from body copy up to titles.
FONTS = [
    # (remote path, sha256, output name, axis limits)
    (
        "newsreader/Newsreader[opsz,wght].ttf",
        "8a08d13f8a6c0d51be379a60af84f945f65369a67e509ee3c3bdcc421254d7c1",
        "newsreader-roman.woff2",
        {"opsz": 16, "wght": (400, 700)},
    ),
    (
        "newsreader/Newsreader-Italic[opsz,wght].ttf",
        "796668611f80b64d5adf182fde3b6f29ed83b4e7cbec7b96937e84ac01364792",
        "newsreader-italic.woff2",
        {"opsz": 16, "wght": 400},
    ),
    (
        "schibstedgrotesk/SchibstedGrotesk[wght].ttf",
        "6ceeadf6be8e1fd7687011c7fa38ed0edd1abe967a0b73d97caec183552e823d",
        "schibsted-grotesk.woff2",
        {"wght": (400, 700)},
    ),
]
LICENSES = {
    "newsreader/OFL.txt": "OFL-Newsreader.txt",
    "schibstedgrotesk/OFL.txt": "OFL-SchibstedGrotesk.txt",
}


def fetch(remote: str, dest: Path) -> None:
    if not dest.exists():
        url = f"{BASE}/{urllib.parse.quote(remote, safe='/,')}"
        request = urllib.request.Request(url, headers={"User-Agent": "curl/8"})
        with urllib.request.urlopen(request) as response:
            dest.write_bytes(response.read())


def main(work: Path) -> None:
    work.mkdir(parents=True, exist_ok=True)
    for remote, name in LICENSES.items():
        fetch(remote, work / name)
        shutil.copy(work / name, OUT / name)
    for remote, sha, out, limits in FONTS:
        src = work / Path(remote).name
        fetch(remote, src)
        if hashlib.sha256(src.read_bytes()).hexdigest() != sha:
            sys.exit(f"{src}: hash mismatch")
        pinned = io.BytesIO()
        instancer.instantiateVariableFont(TTFont(src), limits).save(pinned)
        pinned.seek(0)
        font = TTFont(pinned)
        options = subset.Options()
        options.flavor = "woff2"
        options.layout_features = FEATURES
        options.notdef_outline = True
        options.name_IDs = [0, 1, 2, 3, 4, 6, 13, 14]
        subsetter = subset.Subsetter(options)
        subsetter.populate(unicodes=UNICODES)
        subsetter.subset(font)
        missing = [c for c in REQUIRED if ord(c) not in font.getBestCmap()]
        if missing:
            sys.exit(f"{out}: no glyph for {' '.join(missing)}")
        font.flavor = "woff2"
        font.save(OUT / out)
        print(out, (OUT / out).stat().st_size)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
