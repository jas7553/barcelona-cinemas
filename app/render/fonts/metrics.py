"""Print the size-adjust and vertical overrides for the fallback @font-face rules in
styles/fonts.css. Run with fonttools after subset.py has filled <work-dir>:
    python metrics.py <work-dir> [<fallback-dir>]
Georgia, Arial and Times New Roman are read from macOS (<fallback-dir>, default below).
Liberation Serif and Sans share the advance widths and vertical metrics of Times New
Roman and Arial, so those figures serve the Linux faces too.

size-adjust scales the fallback so its average character width, weighted by letter
frequency in the sample text, equals the webfont's. The ascent, descent and line gap
overrides are the webfont's own, divided by size-adjust because the browser multiplies
them by it."""

import io
import sys
from collections import Counter
from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

SYSTEM = Path("/System/Library/Fonts/Supplemental")

# English, Spanish and Catalan, in the proportions the site's copy will use.
SAMPLE = (
    "The film follows a young projectionist who finds a lost reel in the cellar of an old "
    "cinema and decides to show it to the neighbourhood. La película sigue a un joven "
    "proyectionista que encuentra una bobina perdida en el sótano de un viejo cine y decide "
    "proyectarla para todo el barrio. La pel·lícula segueix un jove projeccionista que "
    "troba una bobina perduda al soterrani d'un vell cinema i decideix projectar-la per "
    "a tot el barri. Showings in the original version with Catalan subtitles, ¿verdad?"
)

# Web faces to match: (label, source file, axis limits for the reference weight).
# The bold reference is 650, between the 600 titles and the 700 page titles.
TARGETS = {
    "newsreader-400": ("Newsreader[opsz,wght].ttf", {"opsz": 16, "wght": 400}),
    "newsreader-650": ("Newsreader[opsz,wght].ttf", {"opsz": 16, "wght": 650}),
    "newsreader-italic-400": ("Newsreader-Italic[opsz,wght].ttf", {"opsz": 16, "wght": 400}),
    "schibsted-400": ("SchibstedGrotesk[wght].ttf", {"wght": 400}),
    "schibsted-650": ("SchibstedGrotesk[wght].ttf", {"wght": 650}),
}

# Each web face with the fallback file it is matched against.
PAIRS = [
    ("Georgia 400", "newsreader-400", "Georgia.ttf"),
    ("Georgia bold", "newsreader-650", "Georgia Bold.ttf"),
    ("Georgia italic", "newsreader-italic-400", "Georgia Italic.ttf"),
    ("Times New Roman 400", "newsreader-400", "Times New Roman.ttf"),
    ("Times New Roman bold", "newsreader-650", "Times New Roman Bold.ttf"),
    ("Times New Roman italic", "newsreader-italic-400", "Times New Roman Italic.ttf"),
    ("Arial 400", "schibsted-400", "Arial.ttf"),
    ("Arial bold", "schibsted-650", "Arial Bold.ttf"),
]


def pin(path: Path, limits: dict) -> TTFont:
    buffer = io.BytesIO()
    instancer.instantiateVariableFont(TTFont(path), limits).save(buffer)
    buffer.seek(0)
    return TTFont(buffer)


def measure(font: TTFont) -> dict:
    upm = font["head"].unitsPerEm
    cmap = font.getBestCmap()
    hmtx = font["hmtx"]
    weights = Counter(c for c in SAMPLE if ord(c) in cmap)
    total = sum(weights.values())
    average = sum(hmtx[cmap[ord(c)]][0] * n for c, n in weights.items()) / total
    hhea = font["hhea"]
    return {
        "width": average / upm,
        "ascent": hhea.ascent / upm,
        "descent": -hhea.descent / upm,
        "gap": hhea.lineGap / upm,
    }


def main(work: Path, fallbacks: Path) -> None:
    targets = {label: measure(pin(work / name, limits)) for label, (name, limits) in TARGETS.items()}
    for label, target_key, file in PAIRS:
        target = targets[target_key]
        fallback = measure(TTFont(fallbacks / file))
        scale = target["width"] / fallback["width"]
        print(
            f"{label:24} size-adjust: {scale * 100:.2f}%; "
            f"ascent-override: {target['ascent'] / scale * 100:.2f}%; "
            f"descent-override: {target['descent'] / scale * 100:.2f}%; "
            f"line-gap-override: {target['gap'] / scale * 100:.2f}%"
        )


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]) if len(sys.argv) > 2 else SYSTEM)
