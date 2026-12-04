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
| 9 Checking the build + cleanup | — | done | #199 |

**Cutover (2026-12-04).** `redesign` merged into `main` (#201) and deployed; `pre-redesign` tags the old `main` for rollback (plan §5). The first scheduled refresh (22:00 Madrid) succeeded: 107 films, all four providers, every alarm OK.

## Open questions

- **Slice 9: VoiceOver pass (needs you).** Plan §4 row 9 asks for one keyboard and VoiceOver pass of Home and a film page. The keyboard walk is automated (`app/e2e/checks/focus.ts`, every page at 390 and 1440); VoiceOver needs a person. Still to do on the live site.

## Decided

- **LCP target (2026-12-04, user; slice 9).** About 2 s, the brief's figure, not the plan's 1.5 s. Lighthouse 12 mobile on real listings: LCP 2.0 s (the first poster), FCP 0.9 s, CLS 0, score 99 (#199, #200).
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
