# Design polish backlog

From a side-by-side of the live film page (The Cat in the Hat) against Letterboxd's, on an iPhone,
2026-12-06. Screenshots: `~/Downloads/IMG_1647–1650.HEIC` (1647 and 1650 Letterboxd, 1648–1649 ours);
convert with `sips -s format jpeg -Z 1400 <in> --out <out>.jpg` to view.

Goal: polished and refined in our own idiom. Don't copy Letterboxd (no dark theme, no backdrop hero).

**Several items change rules in `docs/brief.md`.** Update the brief in the same PR, citing the line,
so the brief stays the source of truth. Film page only so far; check Home and Cinemas for the same
patterns as each item lands.

**Decided against:** moving showtimes above the synopsis. People often need to learn what the film
is before deciding to see it (brief principle 1, "The film leads"). Order stays film → when → where.

## Backlog, in priority order

1. **Bug: external arrows render as emoji on iOS.** A bare `↗` (U+2197) shows as a blue emoji box.
   `app/render/film-parts.tsx:101-105`, `app/render/cinemas.tsx:128-131`, `app/render/film.tsx:222`.
   Use the brief's line icon (brief:169, "external arrow") as an inline SVG like the other icons,
   or at least append U+FE0E. Add a check so no emoji-default glyph ships bare.

2. **Accent only for actions that book.** Red now marks nav, Trailer/IMDb/Letterboxd, "Show every
   language", times, About, Privacy, so nothing stands out. Make times (booking links) the only red.
   Nav, external links, the language toggle and the footer go Ink/Secondary, with underlines or
   icons still marking links (Accent vs Ink is only 2.7:1, brief:123). Changes brief:121, :174.

3. **One continuous surface.** Header and footer are white bands on the beige page, so the page
   looks like it ends twice. Make them Page, separated by hairlines. Changes brief:120.

4. **Showtimes section with less scaffolding.** Today: notice, link, day + caveat, "Afternoon",
   then one time. Make the English/All choice a small control in the SHOWTIMES header instead of a
   sentence plus link; quiet the "More showings may be added" caveat; drop the Afternoon/Evening/
   Late label when a day has few showings. Consider times as tappable chips (chain icon + time).
   Changes brief:69 and the decided wording in `docs/progress.md` (slice 7), so confirm with the user.

5. **"Seen it?" smaller.** The full-width chamfered button is the heaviest thing on the page for a
   secondary action. Make it compact, inline with the links or on the poster corner like Home's seen
   toggle. Keep the chamfer (brand). Changes brief:68.

6. **Quieter type on the film page.** Synopsis at step 0, not step 1 (it looks oversized and ragged
   in a phone column); `text-wrap: pretty` on prose. One tracked small-caps label style for metadata,
   matching SHOWTIMES. Fewer distinct styles in the first screen. Changes brief:148.

7. **First screen on a phone.** The poster takes ~60% of it, with the title below. Show a smaller
   poster beside the title and metadata on phones, so title, director, rating, runtime, genres and
   tagline fit in the first screen. Synopsis follows, then showtimes (order unchanged). Changes brief:161.

8. **Rating reads as empty.** The outline star in "☆ 7.4" looks unrated. Fill the star or label the
   source ("TMDb 7.4"). Changes brief:169 if the star style changes.

9. **Poster depth.** A slight shadow or a stronger `--edge` so posters sit on the page, not in it.

10. **A per-film touch (optional, try last).** Tint a band behind the title block with the poster's
    dominant color, computed at build time. Gives each page a mood for almost no bytes. Weigh against
    #217's image-weight work and the CLS rules.
