# Reading listing pages with a model: prototype findings

December 2026. The reader is in `app/pipeline/reader/`, the eval that scores it in
`app/pipeline/evals/llm-parse/`. The question: can a Bedrock model replace the hand-written parsers
for the English feed and Verdi, so a site redesign doesn't need code changes?

## How it reads a page

1. **Clean** (`reader/clean.ts`), knowing nothing of the site: drop scripts, styles, media, nav, header,
   footer, forms and empty elements; keep only absolute links and digit-bearing `data-`/`x-`/`datetime`
   attributes (bare numeric ids dropped, 8–14-digit date stamps kept); number the links `L0`, `L1`…
2. **Ask** (`reader/reader.ts`) Nova 2 Lite, temperature 0, forced tool use, for the film's title and its
   showtimes grouped by cinema and date, each showtime a string like `"21:20 L12 Atmos"`, all copied
   verbatim.
3. **Check** every value against the page: cinema, time and label words must appear in it, the date
   must be readable and shown on the page, link references must exist, the cinema must be one the
   registry knows (English feed), and the number of showtimes must not fall short of the elements
   whose text starts with a time. Failing showings are left out; if any showing failed, or the count
   fell short, ask once more listing the problems and keep the better reading.
4. **Name the film** from the page's schema.org `Movie` data (`reader/structured.ts`), which both
   sites publish for search engines: its title and IMDb id. The model's title is the fallback. Its
   `datePublished` isn't used: Verdi gives the local release (2025 for Porco Rosso).
5. **Interpret** in code, with the pipeline's existing rules: dates and times (`reader/dates.ts`),
   cinema aliases, Verdi's version labels and event kinds, and Verdi's sala from the Admit One seat
   id.

The model only copies; every decision that has a rule in the codebase stays in code.

## Results

Scored against the real providers replayed over the same recordings (`npm run evals:llm-parse --
parse --recording <dir>`). Recall / precision; every IMDb id matches:

| Recording        | English feed  | Verdi                  |
| ---------------- | ------------- | ---------------------- |
| 2026-11-24 23:03 | 100% / 100%   | provider fails on it   |
| 2026-11-25 00:00 | 100% / 100%   | 100% / 100%            |
| 2026-11-25 19:41 | 99.5% / 100%  | 100% / 100%            |
| 2026-11-27 19:45 | 99.5% / 100%  | 100% / 97.7%           |
| 2026-11-28 21:24 | 100% / 100%   | 100% / 100%            |
| same, redesigned | 100% / 100%   | 100% / 100%            |

"Redesigned" (`--restructure`) renames every data attribute, rewrites "Sun 29 Nov" as "29 Nov (Sun)"
and swaps container and heading elements; the model is unaffected.

What's left:

- **English:** one page (Ebenezer) loses its last three showtimes even after the retry. The count
  check flags it, so it is no longer silent.
- **Verdi:** the 2026-11-27 "extra" showings are the recording's: its pages are identical to
  2026-11-25 19:41's, which scores 100%, so the provider's lookups differ, not the reading. One
  special session's label is misspelt, losing that showing.

## Models

| Model                | Verdict                                                               |
| -------------------- | --------------------------------------------------------------------- |
| Nova Micro           | Out: collapses on long pages (48% recall on English).                 |
| Nova Lite            | Out: 98% English, 75% Verdi; omissions on long pages, empty entries.  |
| Nova 2 Lite          | In: the results above.                                                |

A cheap model first with Nova 2 Lite as fallback doesn't work: Lite's omissions pass every check
except the count, and it pads to meet the count with other films' times.

## Cost

Nova 2 Lite is $0.39 per million input tokens and $3.27 per million output. A full reading of both
sources is about 200k input and 19k output tokens, **about $0.14** with retries (it was $0.23
before link numbering and grouped output). Reading 6 pages at a time takes about 10 s per source.

| Readings              | Per month |
| --------------------- | --------- |
| 4 a day (every refresh) | ~$17    |
| 1 a day               | ~$4.30    |

Caching by page content saves little: English pages change completely every day (past showtimes
drop off). Bedrock batch inference (half price) needs at least ~100 records per job and up to 24 h,
so it doesn't fit. Under $1/month would need the model to write extraction rules that code applies,
checked against a direct reading every run (option B, not built); an independent review judged it
feasible but more to debug.

The English feed's pages also publish schema.org `ScreeningEvent` showtimes, but only about half of
them (271 of 533 on 2026-11-28), so they can't stand in for the reading.

## Not covered by the prototype

- Finding the film pages (feed index, Verdi's cartellera) and fetching Admit One pages: still code.
- The other providers (`sensacine`, `secondary`).
- Bedrock permissions, timeouts, throttling and failures inside the Refresh Lambda.
