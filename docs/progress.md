# Rewrite progress

The orchestrator's state for the `drive-slice` loop (plan §8). Newest entries at the top of each section.

## Status

| Slice | Track | Status | PR |
|---|---|---|---|
| 1 TypeScript foundation + guardrails | — | done | #186 |
| 2 Port the pipeline | data | done | #187 |
| 3 Extend the data | data | done | #192 |
| 4 Renderer and infrastructure | UI | done | #193 |
| 5 Visual foundation | UI | done | #194 |
| 6 Home | — | in progress | |
| 7 Film page | — | not started | |
| 8 Cinemas page | — | not started | |
| 9 Checking the build + cleanup | — | not started | |

## Open questions

- **Home wording the brief doesn't settle (slice 6, non-blocking).** Built as below, all in `app/domain/home/copy.ts`, so changing it is one edit. Recommend accepting as is:
  - Filter choices: "in English" / "in any language"; "on any date" / "today" / "tomorrow" / "on Friday 28"; "in all genres" / "in Drama"; "most relevant first" / "most popular first"; "including films I’ve seen" / "hiding films I’ve seen".
  - Lead line: "12 films showing in English", "12 films showing" (any language), "1 film showing".
  - Nothing matches: "Nothing in English on Tuesday 1." + the first single fix that yields films, in order date → genre → language ("Show any date?", "Show all genres?", "Show any language?").
  - Late night: "Nothing left today. Show tomorrow?"
  - Everything seen: "You’ve seen everything showing." + "Show films I’ve seen".

## Decided

- **About/Privacy copy and Updated wording (2026-11-29, user; slice 5).** Merged as drafted (copy in PR #194); "Updated today/yesterday, HH:MM", then "Updated Wednesday 25, HH:MM" within a week, then "Updated November 18, HH:MM".
- **Site's own pages are sans (2026-11-29, user; slice 5).** About, Privacy, 404 and error (titles and prose) are set in Schibsted Grotesk. Newsreader is only for the films' own words: titles, taglines, synopses. The mocks' serif About predates the brief.
- **Unknown film addresses (2026-11-29, user; slice 4; amends the ended-films decision).** Any `/film/<id>/` matching no current film or `previous_ids` (retired after 30 days, a legacy slug, a typo) gets a **302** home, not a 301: nothing keeps retired IDs, and a browser keeps a 301 for good, so a film returning under the same TMDb ID would stay unreachable from that bookmark.
- **404 and error wording (2026-11-29, user; slice 4).** 404: "Nothing's showing at this address." + "Back to what's showing". Error page: "Something went wrong on our end. Try again in a minute."
- **Published-through vs presales (2026-11-28, user; slice 3; changes the slice-1 schema).** `published_through` is the last day of a cinema's full programme and may come before isolated presale showings listed after a gap; days after it count as partly published. Option rejected: dropping the presales (premieres would vanish).
- **Ended films (2026-11-24; slices 3 and 7).** Kept in the document for 30 days after their last showing. The film page shows the film's details and "No longer showing in Barcelona." with a link home. After 30 days the address redirects home (302, per the 2026-11-29 decision).
- **Film title (2026-11-24; slice 3).** TMDb's English title, falling back to the listed title for unmatched films. No `original_title` field.
- **Real recordings (2026-11-24; slice 3).** `app/pipeline/fixtures/recorded/full-2026-11-24-2303/` holds a full live run: all four sources and TMDb, 101 films, 659 responses, 22 MB. It's untracked so far: slice 3 decides what to commit (likely trimmed, or kept outside git) when it builds the eval sets from it.

## Slice log

(The slice in progress: its task breakdown, decisions made without escalation, rejected and parked review findings, and plan changes. When it merges, its log moves to the top of `docs/progress-archive.md`.)

### Slice 6: Home

Branch `slice/6-home`.

**Approach.** Pure domain functions in `app/domain/` turn `(document, now, query)` into a Home view: stale cinemas dropped (36 h since `checked_at`), started showings dropped, language/date/genre filters on showings then films, three sections (Last chance, Starting soon, Now showing) with card notes, sorts (relevance blend of a vote-weighted rating and popularity, ties by showing count; most popular), lead line count, filter sentence, empty/late-night/all-stale states with the single fixing change. The query is parsed with zod at the boundary; defaults are omitted from URLs. The page renders server-side; the client swaps `<main>`'s results in place on a picker change (fetch + `replaceState`, focus kept), the seen toggle writes `btw-seen`, and one CSP-hashed pre-paint inline script fades seen films and, with `seen=hide`, hides them and fixes the count and the "everything seen" line before first paint (plan §3 Browser). `<noscript>` submit button for the form.

**Tasks**

| # | Task | Role | Runs |
|---|---|---|---|
| T0 | Tests from the brief and plan only. Domain table tests per rule at their boundaries (stale 36 h edge, started showings, English default, date list and filter, genre, Last chance exact and lower-bound published-through, card notes, Starting soon note, sections, sorts, lead line, sentence, nothing-matches fix, late night, all stale, query parsing and canonical URLs); fast-check properties (no started/stale/unknown-version showing in the default view, Last chance never granted early, filters only remove, sort total and stable). E2E: home page × states in `pages.ts`, aria snapshots (sentence, section headings), filters survive Back/reload/shared link, picker focus kept after swap, no-JS form, seen toggle/fade/hide, everything-seen line, no shift with seen hidden. Typed stubs. Accept: compile, fail for the right reason. | Test writer | first |
| T1 | Domain: implement the stubs; relevance blend tuned against a real document (a committed script prints the ranking). Accept: T0 domain tests green; ranking printout. | Subtle builder | after T0, parallel with T2 |
| T2 | Home UI: page, filter sentence (native selects, noscript submit), grid and cards, sections and notes, states, client filter swap, seen toggle, pre-paint script + CSP hash (constant and `template.yaml`), styles; fixture's "Gap Test" titles made realistic. Accept: T0 e2e green; `check`, `test`, `e2e`, `budgets`, `shots`. | Subtle builder | after T0; merges T1 |
| T3 | Verify, code + visual review, `slice-done`, PR. | Orchestrator | last |

**Decisions (no escalation needed)**
- T0 done (291663a): stubs in `app/domain/home/` (query, showings, sections, sort, copy, view) and `app/render/home-query.ts` (zod parse; domain can't import zod); 194 failing vitest tests (stubs) incl. fast-check properties; 9 Home states in `pages.ts`, late-night and all-stale e2e servers, `home.spec.ts`. Found a real bug: `isCalendarDay` throws on `2026-13-01` (so `/day/2026-13-01/` errors, not 404); fix in T1. Refinements accepted: a film that has already shown today isn't Starting soon; date and genre options don't depend on language.
- T1 done (e711fc8): `relevance = weightedRating + 1·log10(1 + popularity)`, `weightedRating = (votes·avg + 300·7.0)/(votes + 300)`, unrated → 7.0, ties by showings, title, id. Weight 1.5 let Hexed (6.0) pass Wild Horse Nine (7.9); 0.75 let the Alien re-release pass Resident Evil. `npm run ranking -- <doc> [--now]` (`app/render/ranking.ts`: pipeline can't import domain, domain can't do I/O); the replay needs `TMDB_API_KEY=<any>` to keep ratings. `isCalendarDay` fixed.
- Order: T1 then T2 (T2 renders T1's output), not parallel.
- T2 done (f836dde, +1016/−29, ~330 of it tests; cut short once by the usage limit and resumed): `app/render/home.tsx`, `app/client/filters.ts`, `app/shared/seen.ts` (`btw-seen` stays a JSON id list, same as legacy, so no migration; a film counts as seen under any `previous_ids`). CSP hash computed from `SEEN_SCRIPT` in `csp.ts`, mirrored in `template.yaml`. Home gzip 5.8 KB HTML, 3.2 KB CSS, 1.6 KB JS.
- T2 disputed five earlier tests; orchestrator fixed them (01c0246): slice-4/5 tests assumed the bare Home (h1 "Films", every film linked, no inline script, though plan §3 allows one hashed pre-paint script); the shell's quote check now skips `<noscript>` (cheerio reads it as raw text); T0's `goBack()` waited for `load`, which a bfcache restore never fires.
- **Review round 1** (code + visual). Fix: late night missed when only dubbed showings remain tonight (checked under the query's language); failed swap fell back with `location.assign` (now `replace`, one word, so Back still leaves); card links at step −1 bold (→ step 0); title spacing varying with line count; phone filter sentence spread like a list; a some-seen shot state. Complexity: `withTimes`, `section-id.ts`, the `SEEN_KEY` re-export, impossible guards in `cardNote`, repeated work in `emptyState`. **Parked** (BACKLOG): after-midnight Last chance note reads as past; swap leaves the form unswapped; toggles shown with storage blocked; shots wrap past 16,384 px. **Rejected:** lazy posters blank in full-page shots (space reserved; a capture artifact).
- Fix round done (2bd4ad2, +81/−61); `withTimes` kept (the HH:MM check needs `<time>`). Comments trimmed (6582136). Real Safari 390 on a real document: reload and Back land at the same place, unmoved 2 s later.
- WebKit scroll check at home/default 390 fails only under full-suite load on macOS (passes alone 3/3): fonts arrive after scroll restore and the fallback wraps differently. Judged on Linux CI.
- BACKLOG "Fix before slice 6" (published-through bridge, `/find` evidence, id pass order): user kept it parked (2026-11-29).
