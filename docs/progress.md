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
| 7 Film page | — | done | #196 |
| 8 Cinemas page | — | in progress | |
| 9 Checking the build + cleanup | — | not started | |

## Open questions

(none)

## Decided

- **Film page wording and styling (2026-12-01, user; slice 7).** Merged as drafted; all in `app/domain/film/copy.ts`: "Hiding 21 showings not in English." / "Show every language"; under `?lang=all` "Showing every language." / "Show English only"; "More showings may be added"; "No longer showing in Barcelona."; "No showings to list right now."; "dubbed" and "after midnight" after the cinema name. "Showing at" on toggles keep the outline with a filled Ink tick (not filled Ink: every cinema starts on); cinema names in showtimes are Ink, times Accent.
- **Film page view rules (slice 7; slice 8 may reuse).** `filmView` in `app/domain/film/view.ts` builds on `listedShowings`; the day note counts every full-coverage cinema with a `published_through`; Google Maps links are `mapsUrl` (name + `query_place_id`); chain order is `app/shared/chains.ts`; `allStale` in `app/domain/home/showings.ts` serves Home and the film page. The pre-paint stylesheet always reveals `[data-scripted]` (JS-only controls) before first paint.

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

### Slice 8: Cinemas page

Branch `slice/8-cinemas`.

**Approach.** A pure `cinemasView(doc, now, lang)` in `app/domain/cinemas/`: every registry cinema, grouped by chain (`CHAINS` order), alphabetical by name within; each with the films that have a listed showing there (`listedShowings`: not stale, not started, in the language), in Home's relevance order. Lead line counts cinemas with at least one listed film. Map: port the legacy projection (`src/domain/map.ts`: 42° tilt, coast, sea, parks) without labels, roads, areas, home, rings or distances; pins are the cinema icons, nudged apart so none overlap. The page: lead line, map, name list (links to `#<id>`), chain groups, entries (icon, name, neighborhood, description, Directions ↗ and Website ↗, posters linking to the film page). `?lang=all` lists every language; only there do La Maquinista and Filmoteca carry "English showings only".

**Tasks**

| # | Task | Role | Size | Runs |
|---|---|---|---|---|
| T0 | Tests from the brief and plan: `cinemasView` table tests (grouping and order, stale and started hidden, language, count, cinema with nothing listed, English-only note only under `lang=all`, all stale); map placement tests ported (every pin inside the frame, no two pins overlap, each pin near its true position, sea below land); e2e: cinemas states in `pages.ts` (default, `lang=all`), name list and anchors, legacy `/cinema/<id>/` redirect lands on the entry, poster links. Typed stubs. Accept: compile, fail for the right reason. | Test writer | stubs ~40 | first |
| T1 | Domain: `cinemasView` + map geometry. Accept: T0 domain tests green. | Subtle builder | ~200 | after T0 |
| T2 | Page UI: `app/render/cinemas.tsx`, map SVG, styles, copy file. Accept: T0 e2e green; `check`, `test`, `e2e`, `budgets`, `shots`. | Subtle builder | ~300 | after T1 |
| T3 | Verify, code + visual review, `slice-done`, PR. | Orchestrator | — | last |

**Decisions**
- **Language (2026-12-04, user).** English by default, `?lang=all` too; the "English showings only" note only under `?lang=all`; a cinema with nothing listed keeps its entry, without posters.
- **Map pins aren't links** (brief wins over plan: "one static map", and the name list does the jumping). 19 pins can't each get a 44 px target on a phone-width map. The map is one labelled image.
- Wording drafted by the builders in one copy file, shown to the user at merge (as slices 6–7). No "·" separators (brief rule), unlike the mock.
- T0 done (eefd2b2): stubs `cinemasView`, `directionsUrl` (`app/domain/cinemas/view.ts`), `cinemaMap` (`map.ts`, pins as `pinSize` squares with their `projected` point), `leadLine` and `ENGLISH_ONLY` in `copy.ts`; 29 failing unit tests, `cinemas.spec.ts`, cinemas states `lang-all` and `all-stale` (the only way to show the all-stale wording). Relevance ties and chain headings left to the builder. T1 and T2 go to one builder, two commits.
- T1 done (00b6bea, ~147 lines): one relevance sort of all films (Home's `sortCards`), then filtered per cinema; map pins pushed apart along the smaller overlap, ≤ 100 rounds (max nudge ~12 px of 20). T2 done (80fa09f, ~270 lines): `app/render/cinemas.tsx`; the lead line is the h1 (as Home), so `no-js.spec.ts`'s expected "Cinemas" heading changed; one SVG map (viewBox 358×240, capped 36rem); registry apostrophes made curly (`shell.test.ts` requires it). No client JS, no CSP change.
- Orchestrator check: `check`, `test` (1773), cinemas/pages/no-js e2e (144) green; shots read at 390 and 1440. Phone shots over 16,384 px wrap to the top: a WebKit screenshot limit, not the page.
- **Review round 1** (code + visual). Fix: Directions gets the brief's pin icon (must-fix; ↗ kept, it's external); map bounds include the sea and Collserola so it reads as Barcelona; pins separated with a gap; name list one row per chain; no per-entry empty line when all stale. Complexity: path clipping replaced by the overflow check skipping SVG internals; `MIN_SPAN` dropped; pins carry their cinema; `directionsUrl` and `mapsUrl` in one module; unstyled wrapper; the map's "one scale" test (pins more than the brief). **Parked** (BACKLOG): long title on a placeholder thumbnail. **Rejected:** e2e using `cinemasView` as its oracle (it checks the page renders the view; the unit tests cover the rules). Re-review: the pin icon only.

