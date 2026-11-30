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
| 6 Home | — | done | #195 |
| 7 Film page | — | in progress | |
| 8 Cinemas page | — | not started | |
| 9 Checking the build + cleanup | — | not started | |

## Open questions

- **Slice 7: "Showing at" toggle on-state (visual; brief departure).** The brief says buttons are "Filled Ink only for an "on" state". With every cinema on by default, an 18-cinema film shows a solid black wall of toggles. Built: "on" keeps the plain outline with a filled Ink tick; "off" goes muted. Options: (a) as built (recommended: calm, and the tick still carries the state); (b) brief-literal filled Ink for every on toggle.
- **Slice 7: cinema names in showtimes are Ink, not Accent (visual; brief departure).** The brief says links are Accent. Each showing has two links side by side (time to book, name to Maps); both in Accent reads as a red wall. Built: times Accent and underlined, names Ink. Options: (a) as built (recommended: the time is the action; the name reads as a label); (b) both Accent.

## Decided

- **Home wording (2026-11-30, user; slice 6).** Merged as drafted; all of it in `app/domain/home/copy.ts`: "in English / in any language", "on any date / today / tomorrow / on Friday 28", "in all genres / in Drama", "most relevant first / most popular first", "including / hiding films I’ve seen"; "12 films showing in English" or "12 films showing"; nothing matches = "Nothing in English on Tuesday 1." + the first single fix that yields films (date → genre → language); late night "Nothing left today. Show tomorrow?"; "You’ve seen everything showing." + "Show films I’ve seen".
- **Home view rules (slice 6; slices 7–8 reuse them).** Showing filters live in `app/domain/home/showings.ts` (`isStale`, `hasStarted`, `showingDay`, `inLanguage`, `listedShowings`); query parsing in `app/render/home-query.ts`. Last chance beats Starting soon; sections and notes come from showings after stale, started and language filters, then date and genre remove films; an unlisted date falls back to any date. Relevance = weighted rating (300-vote prior at 7.0) + 1·log10(1 + popularity); `npm run ranking -- <doc>` prints it.
- **Seen state before first paint (slice 6).** WebKit doesn't run MutationObserver callbacks before a rendering update, so the pre-paint script styles seen films through a constructed stylesheet keyed on IDs, not by editing elements. The three web fonts are preloaded from every page's head, because WebKit restores scroll before late fonts and then shifts by whole lines.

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

### Slice 7: Film page

Branch `slice/7-film`.

**Approach.** A pure domain function in `app/domain/film/` turns `(film, cinemas, now, lang)` into a film view: showings from non-stale cinemas, not started, in the language (`lang=en` default, `?lang=all`), grouped by cinema day (06:00 rollover) into Afternoon (<17:00), Evening (17:00–20:59) and Late (≥21:00, plus 00:00–05:59 of the next calendar date, sorted last and marked "after midnight"); columns with no showings on any day dropped; a "More showings may be added" note on days past any full-coverage cinema's `published_through` (plan §3 #2, #13); the count of showings hidden by language, for the note and link; "Showing at" cinemas grouped by chain, then alphabetical; ended (no showings at all) → "No longer showing in Barcelona." + link home. Each showing line: cinema icon + short name linking to Google Maps (`/maps/search/?api=1&query=<name>&query_place_id=<place_id>`, no arrow), time linking to `booking_url`, or to the cinema's `website_url` with ↗. The page reuses the Home poster, facts and links (moved out of `home.tsx`) and the seen toggle (`data-film-card`). The "Showing at" filter is client-only (hidden without JS): all on; tapping one when all are on shows only it, then taps toggle; "Show all" resets; days left empty are hidden. The brief wins over the mocks: no cinema preview card.

**Tasks**

| # | Task | Role | Size | Runs |
|---|---|---|---|---|
| T0 | Tests from the brief and plan only: domain table tests (16:59/17:00/20:59/21:00/00:30/05:59; started and stale hidden; language and hidden count; day note incl. English-only coverage ignored; empty columns dropped; cinema grouping; booking vs site-only; maps URL; ended). E2E: film states in `pages.ts` (default, `lang=all`, hiding note, many cinemas, after midnight, ended, unmatched), "Showing at" filter, accessible showing names ("21:30, Mooby Balmes, Friday 28, books online"), no-JS. Typed stubs. Accept: compile, fail for the right reason. | Test writer | stubs ~60 | first |
| T1 | Domain: implement the stubs. Accept: T0 domain tests green. | Subtle builder | ~150 | after T0 |
| T2 | Film page UI: layout (side column only when main ≥ ~600 px), header block, Seen it?, showtime grid, notes, Showing at toggles + client filter, styles; showing-line icon size keeps the code legible (BACKLOG). Accept: T0 e2e green; `check`, `test`, `e2e`, `budgets`, `shots`. | Subtle builder | ~400 | after T1 |
| T3 | Verify, code + visual review, `slice-done`, PR. | Orchestrator | — | last |

**Decisions (no escalation needed)**
- Wording drafted by the builders in one copy file, shown to the user at merge (as slice 6).
- T0 done (1e0c758): stubs `filmView`, `mapsUrl` (`app/domain/film/view.ts`), copy in `copy.ts`; 47 failing domain tests, `film.spec.ts`, new film states in `pages.ts` (lang-all, hiding-note 900008, many-cinemas 900010, after-midnight 900003 with `?lang=all`, since its audio is unknown). Its ambiguities, decided: a full-coverage cinema with no `published_through` (lists nothing) is ignored for the day note; "Showing at" is alphabetical by short name (the label shown); a film with showings but none listed and none hidden by language shows one plain line (not ENDED, which would be false); the ended page's home link keeps `?lang=all`; after-midnight showings say so in their accessible name; days with nothing listed get no row; "Showing at" lists only cinemas with a listed showing.
- T1 done (428a622, +77/−19): `filmView` on top of `listedShowings`; chain order moved to `app/shared/chains.ts` (schema, icon sheet, domain); Home's "Friday 28" formatter shared as `weekdayAndDate`. The day note counts every full-coverage cinema, not only this film's (plan §3 #13). Drafted wording: "Hiding 3 showings not in English." / "Show every language"; "00:30 after midnight, Mooby Balmes, Friday 28, books online".
- T2 done (7ad4c0c, ~600 source lines vs ~400 estimated, 238 of it CSS): `app/render/film.tsx`, `film-parts.tsx` (Home's poster/facts/links moved, not copied), `app/client/showing-at.ts`. The pre-paint script also un-hides `[data-scripted]` (the Showing at group), so the group doesn't shift the showtimes in after load; CSP hash updated in `csp.ts` and `template.yaml`. Showing-line icons 28 px (code ~11 px, from ~8; BACKLOG item resolved). Side column via container query at 54.5rem. Phone poster full width, not beside the title (beside it, the title rewrapped on the font swap: CLS 0.026).
- Orchestrator check: `check`, `test` (1746), film/no-js/pages e2e, budgets (many-cinemas 7.6 KB HTML) green. At 390 a showing breaks into icon / time / name on three lines: sent to review.
- **Review round 1** (code + visual). Fix: phone grid (a showing must be one line: time-of-day groups stack inside a day where three columns don't fit); 820 names wrapping (icon gap); under `?lang=all` dubbed showings marked and a link back to English only (brief: "Every showing is marked as original version or dubbed"); Showing at only with ≥ 2 cinemas; after-midnight marker after the name, not read twice; day note out of the narrow label column; note links underlined; Seen it?/Showing at revealed by the pre-paint stylesheet, not the MutationObserver (WebKit may run it after paint: a possible jump); all-stale wording reuses Home's. Complexity: `FilmShowing.startsAt` and its test, copy-constant tests, `find` → `includes`, stale comments. **Parked** (BACKLOG): same-time order; Show all enabled at rest. **Rejected:** tabular colon looks loose (the brief asks for tabular figures). Re-review: the three must-fixes (phone grid, 820, language marking) only.


