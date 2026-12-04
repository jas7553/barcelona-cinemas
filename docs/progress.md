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
| 8 Cinemas page | — | done | #198 |
| 9 Checking the build + cleanup | — | in progress | |

## Open questions

- **Slice 9: VoiceOver pass (needs you).** Plan §4 row 9 asks for one keyboard and VoiceOver pass of Home and a film page. The keyboard walk is automated (`app/e2e/checks/focus.ts`, every page at 390 and 1440); VoiceOver needs a person. Recommendation: do it on your iPhone during the cutover walk (plan §5 step 2) rather than block the slice.
- **Slice 9: Lighthouse.** Running `npx lighthouse` was blocked in this session. Measured instead with Playwright Chromium under Lighthouse's slow-4G + 4× CPU settings on a real-listings document; the numbers are in the PR. If you want the literal Lighthouse figure: `! npx -y lighthouse@12 <url> --only-categories=performance` against `npm run serve`.

## Decided

- **Cinemas page (2026-12-04, user + slice 8).** English by default, `?lang=all` too; "English showings only" only under `?lang=all`; every registry cinema keeps an entry (no posters when nothing is listed). The map isn't interactive (brief: "one static map"; the name list does the jumping); legacy projection without labels, roads or distances, two fixed points frame the sea and Collserola. `mapsUrl` and `directionsUrl` live in `app/domain/maps.ts`. Registry wording uses curly apostrophes (it's site text). Wording drafted in `app/domain/cinemas/copy.ts`.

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

### Slice 9: checking the build + cleanup (branch `slice/9-cleanup`)

Already in place from earlier slices: axe (WCAG 2.2 AA tags) and a keyboard walk on every page × state at 390 and 1440, gzip budgets in CI (`npm run budgets`). So "page budgets in CI" and "axe in CI" need no new code.

| # | Task | Files | Acceptance | Role | Size | Parallel |
|---|---|---|---|---|---|---|
| T1 | Delete Python and the old front end | root `*.py`, `providers/`, `tests/`, `requirements*.txt`, `pyproject.toml`, `Makefile`, `scripts/`, `src/`, `ssg-lambda/`, `public/`, root `e2e/`, root `playwright.config.ts`, `vite.config.ts`, root `tsconfig*.json`, legacy `eslint.config.js`; `legacy:*` scripts and legacy-only deps; CI `backend`/`frontend`/`e2e` jobs (cfn-lint kept); Python and legacy pre-commit hooks; dependabot pip; `template.yaml` `ApiFunction`, its schedule, alarm, Python globals, root `listings.json` IAM; `deploy.sh` Python import smoke test; `.gitignore`/`.samignore` legacy lines | `npm run check`, `npm test`, `npm run e2e`, `npm run budgets` pass; cfn-lint clean; `sam build` succeeds; no grep hits for removed paths outside docs | Mechanical (Sonnet) | ~+40 / −many | with T3, T4 |
| T2 | Rewrite README, CONTEXT.md, CLAUDE.md, AGENTS.md; delete historical `docs/mpa-refactor-*.md`; slice-done Commands table without `legacy:*` | docs | Describes only the new site; commands match `package.json` | Mechanical (Sonnet) | docs only | after T1 |
| T3 | Checking the build: real-listings Home render + shots; one-off Lighthouse (mobile 4G, LCP ≤ 1.5 s) on Home, a film, Cinemas; brief checklist table mapping each "Checking the build" and "States and edge cases" rule to a test or screenshot, gaps listed | no source changes expected | Table with evidence per rule; Lighthouse numbers; gaps reported | Orchestrator + Sonnet for the checklist | 0 | with T1 |
| T4 | Triage `BACKLOG.md` (local only): drop items about deleted code or fixed issues, keep live ones with current paths | `BACKLOG.md` | Every remaining item names code that exists | Mechanical (Sonnet) | 0 | with T1 |

Manual (user): VoiceOver pass of Home and a film page (plan §4 row 9).

**Log.**
- T1 (deletion) also removed six alarms on the Python `BarcelonaMovieDatabase` metrics; the TypeScript `Refresh*Alarm`, `RefreshV2HeartbeatAlarm` and `RenderErrorAlarm` replace them. Kept: `deploy.sh`'s `python3` snippets that read `samconfig.toml` (no TOML parser in Node without a dependency).
- T3 checks found Home's first poster was the LCP at ~3.0 s (390 px, slow 4G + 4× CPU, real listings), because phones fetched w780 and every eager poster competed. Added T5 (Opus): accurate `sizes`, no w780 on Home, `fetchpriority="high"` on the first poster, 2 eager. Now 1.7–1.9 s at phone widths. Also added the two layout tests the checklist found missing: Home column counts at 5 widths, film side column at 820 and 1180.
- Review: no must or should fix. Fixed the cheap edge and complexity findings (dead template Globals, cfn-lint pinned to 1.56.1, `.node-version` (Node 22) deleted, README setup and deploy prerequisites). Parked: `sizes` drift at 600–775 px and below 368 px; first card without a poster; font-swap CLS at 360 px; all-caps TMDb title.
