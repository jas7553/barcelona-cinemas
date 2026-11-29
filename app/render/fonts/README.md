# Fonts

Self-hosted subsets of Newsreader (roman 400-700, italic 400) and Schibsted Grotesk (400-700), both SIL OFL 1.1 (`OFL-*.txt`). Sources: `ofl/newsreader` and `ofl/schibstedgrotesk` in the google/fonts repo, pinned to the commit and sha256 sums in `subset.py`. Newsreader's optical size axis is pinned at 16.

Rebuild the woff2 files (needs `fonttools` and `brotli` in a throwaway venv outside the repo):

    python subset.py /tmp/fonts-work

`metrics.py` computes the `size-adjust` and override figures pasted into the fallback faces in `../styles/fonts.css`. The glyph set in `subset.py` and the `unicode-range` there must stay in step.

    python metrics.py /tmp/fonts-work

It reads Georgia, Arial and Times New Roman from macOS; Liberation Serif and Sans have the same metrics as Times New Roman and Arial.
