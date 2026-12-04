# Inline recordings

Pages and payloads the old Python tests built inline, as recording sets in
the recorded-HTTP format, with the Python output in `../../goldens/inline/`.
The Python pipeline and its generator (`tests/parity/inline_cases.py`) are deleted,
so these are fixed files: edit them only to match a deliberate change in behavior.

Layout: `<kind>/<case>/` holds `manifest.json` (an array of
`{method, url, status, contentType, file}`; match `url` exactly), the body
files, and `case.json`. `case.json` has `description`, `source`, `now` (the
frozen instant) and, by kind:

- `english_cinema_bcn`, `secondary`: `config.listingsFeedUrl` / `config.secondaryListingsUrl`
  (the secret URLs, replaced by `*.example.test` stand-ins).
- `verdi`: optional `salaMap` ({session id: cinema key}, the cached map the provider is seeded with).
- `sensacine`: `sensacine.ids` (cinema key to theatre id, in order) and
  `sensacine.daysAhead`: the theatres and days the provider is narrowed to.
- `tmdb`: `movies` (input to enrichment), optional `cached` (previous refresh's movies),
  optional `reconcileFirst` (reconcile `movies` at stage "collection" first).
- `tmdb-rank`: `title`, `results`, optional `year`, `today`; or `details` (first-run window cases).
- `reconcile`: `movies`, optional `stage`.

All cases use the repo's `cinemas.json` (snapshot: `../../cinemas.json`).
TMDb URLs are stored without the credential parameter, the others in request order.

Goldens (`../../goldens/inline/<kind>/<case>.json`): provider kinds and `tmdb`/`reconcile`
are objects with `result` (or `error` `{type, message}`), `requests` (URLs asked for; sorted
except for `tmdb`, where the order is the behavior) and `events` (structured log events);
`tmdb` has `enriched`, `reconciled`, `stats`, `requests`, `events` instead of `result`.
`tmdb-matches.json` lists the chosen TMDb film per listed title, per case.

Live sets (`../live-<date>/`, recorded with the old Python `tests/parity/record.py`) use the same manifest
format; their `case.json` has `now`, `sensacine.{ids,daysAhead}` and `verdi.slugs`
(the film pages the provider is narrowed to; the cartellera body is stored whole).
Their goldens are plain arrays: `verdi.json`, `sensacine.json`, `reconciled.json`
(`reconcile(verdi + sensacine, stage="collection")`), and `sensacine-by-version/<key>.json`:
the SensaCine fetch with each page's `<key>` showtimes filed under `original` and the other
versions removed, one file per version key that has showtimes.

## Cases and the old Python tests they came from

- `english_cinema_bcn/catalog-multi-film`: test_listings_provider.py (test_fetch_returns_movie_with_title_from_catalog, test_fetch_returns_correct_showtime, test_fetch_maps_alias_cinema_names_and_sets_vo_language, test_premium_format, test_redesigned_site_names_resolve_to_registry_keys)
- `english_cinema_bcn/film-page-http-error`: test_listings_provider.py (test_fetch_returns_movie_with_title_from_catalog (error path))
- `english_cinema_bcn/no-film-cards`: test_listings_provider.py (test_fetch_ignores_unknown_cinemas (the empty-result neighbour))
- `english_cinema_bcn/year-rollover-and-bad-labels`: test_listings_provider.py (test_parse_showtime_label_standard, test_parse_showtime_label_next_year_rollover, test_parse_showtime_label_invalid_returns_empty)
- `reconcile/disjoint-info-fields-merge`: test_reconcile.py (test_dedup_showtimes_merges_disjoint_info_fields)
- `reconcile/identical-showtimes-collapse-and-sort`: test_reconcile.py (test_reconcile_dedups_identical_showtimes_across_copies, test_dedup_showtimes_preserves_first_seen_order)
- `reconcile/imdb-and-title-only-copies-merge`: test_reconcile.py (test_reconcile_merges_imdb_and_titleonly_copies_and_unions_showtimes, test_same_movie_falls_back_to_title_when_one_side_lacks_imdb)
- `reconcile/info-merge-never-overwrites`: test_reconcile.py (test_dedup_showtimes_merge_never_overwrites_a_present_value)
- `reconcile/merge-coalesces-fields`: test_reconcile.py (test_reconcile_picks_longest_title, test_reconcile_coalesces_first_non_null_field, test_merge_pair_coalesces_english_title, test_merge_pair_english_title_absent_when_neither_side_has_it, test_merge_pair_preserves_enriched_at, test_merge_pair_preserves_tmdb_match_version, test_merge_pair_preserves_zero_vote_count)
- `reconcile/same-title-different-imdb-stay-apart`: test_reconcile.py (test_reconcile_keeps_same_title_copies_with_different_imdb_ids_apart, test_reconcile_keeps_distinct_films_separate, test_same_movie_different_imdb_never_matches_even_with_same_title)
- `reconcile/showtime-info-fields-win-in-either-order`: test_reconcile.py (test_dedup_showtimes_info_field_wins_regardless_of_order)
- `reconcile/summary-counts-merges-and-deduped-showtimes`: test_reconcile.py (test_reconcile_summary_accounts_for_merged_movies_and_showtimes, test_reconcile_summary_ignores_same_title_merges_as_routine)
- `reconcile/summary-names-cross-title-merges`: test_reconcile.py (test_reconcile_summary_names_films_merged_across_different_titles)
- `reconcile/title-folded-in-by-earlier-imdb-merge`: test_reconcile.py (test_reconcile_matches_a_title_folded_in_by_an_earlier_imdb_merge)
- `reconcile/title-normalisation`: test_reconcile.py (test_normalize_title_casefolds_and_collapses_whitespace, test_normalize_title_strips_edge_punctuation_and_quotes)
- `secondary/no-shops-payload`: test_secondary_provider.py (test_extract_shops_payload_raises_for_missing_blob)
- `secondary/shop-aliases-by-slug-and-code`: test_secondary_provider.py (test_fetch_maps_slug_and_code_aliases_without_branded_names)
- `secondary/shops-english-and-subtitled`: test_secondary_provider.py (test_fetch_parses_english_audio_and_english_subtitles, test_fetch_builds_english_booking_url_from_shop_template, test_fetch_skips_non_english_entries)
- `secondary/shops-payload-not-json`: test_secondary_provider.py (test_extract_shops_payload_raises_for_missing_blob (decode neighbour))
- `sensacine/english-films-booking-and-formats`: test_sensacine_provider.py (test_fetch_returns_english_films_only, test_fetch_sets_booking_url_from_default_provider, test_fetch_sets_subtitle_lang_from_tags, test_fetch_sets_premium_format_from_tags, test_fetch_sets_audio_lang_english_for_english_film, test_fetch_uses_relay_url_when_no_default, test_fetch_fills_the_mooby_template_with_that_cinemas_theatre, test_fetch_dedupes_same_movie_across_dates, TestHelpers::test_booking_url_skips_a_template_it_cannot_fill)
- `sensacine/every-page-fails`: test_sensacine_provider.py (test_fetch_fails_when_every_page_fails)
- `sensacine/madrid-day-boundary`: test_sensacine_provider.py (TestFetchDates::test_picks_madrid_day_when_utc_still_on_previous_day)
- `sensacine/page-failure-reported`: test_sensacine_provider.py (test_fetch_keeps_the_rest_when_a_few_pages_fail_and_reports_them)
- `tmdb/cache-hit-by-localized-listing-title`: test_enricher.py (test_cache_hit_when_scraper_title_matches_cached_scraper_title)
- `tmdb/cached-matches-with-different-titles-left-alone`: test_enricher.py (test_cached_matches_with_different_titles_are_left_alone)
- `tmdb/cached-namesake-clash-looked-up-again`: test_enricher.py (test_a_cached_match_sharing_its_title_with_another_film_is_looked_up_again)
- `tmdb/credits-failure-is-non-fatal`: test_enricher.py (test_credits_fetch_failure_is_non_fatal)
- `tmdb/current-release-over-older-namesake`: test_enricher.py (test_enrich_matches_the_current_release_over_an_older_namesake)
- `tmdb/english-title-listing-reuses-cached-film`: test_enricher.py (test_a_listing_under_the_english_title_reuses_the_cached_film)
- `tmdb/exact-title-over-popularity`: test_enricher.py (test_exact_title_match_preferred_over_popularity)
- `tmdb/fresh-cache-hit-makes-no-requests`: test_enricher.py (test_reuses_cached_metadata)
- `tmdb/invalid-tmdb-fields-discarded`: test_enricher.py (test_invalid_tmdb_fields_are_safely_discarded, test_vote_count_absent_when_tmdb_omits_it, test_original_lang_absent_yields_none)
- `tmdb/lone-short-still-matches`: test_enricher.py (test_a_lone_short_still_matches)
- `tmdb/match-from-older-rules-is-looked-up-again`: test_enricher.py (test_a_match_from_older_rules_is_looked_up_again)
- `tmdb/new-film-without-spanish-release-keeps-tmdb-rank`: test_enricher.py (test_a_new_film_missing_its_spanish_release_keeps_its_tmdb_rank)
- `tmdb/new-title-full-metadata`: test_enricher.py (test_fetches_tmdb_for_new_title, test_fetches_director_and_cast_from_credits, test_an_english_title_that_matches_is_searched_once)
- `tmdb/no-exact-title-top-result-stands-in`: test_enricher.py (test_without_an_exact_title_the_top_result_stands_in)
- `tmdb/preview-inside-recency-window`: test_enricher.py (test_recency_window_admits_a_preview_but_not_an_announced_film)
- `tmdb/provider-year-picks-that-film`: test_enricher.py (test_provider_year_picks_the_film_from_that_year)
- `tmdb/quoted-title-does-not-reuse-cache`: test_enricher.py (test_cache_reuse_does_not_cross_exact_title_variants)
- `tmdb/remade-title-lands-on-one-film`: test_enricher.py (test_every_provider_copy_of_a_remade_title_lands_on_one_film)
- `tmdb/repeat-lookup-falls-back-to-known-english-title`: test_enricher.py (test_a_repeat_lookup_falls_back_to_the_known_english_title)
- `tmdb/repeat-lookup-goes-by-listed-title`: test_enricher.py (test_a_repeat_lookup_goes_by_the_listed_title_not_the_earlier_guess)
- `tmdb/repertory-classic-over-namesake-never-released-in-spain`: test_enricher.py (test_repertory_classic_beats_a_recent_namesake_never_released_in_spain)
- `tmdb/search-failure-leaves-movie-bare`: test_enricher.py (test_lookup_failure_returns_movie_without_metadata)
- `tmdb/short-loses-same-title-tie-to-feature`: test_enricher.py (test_a_short_loses_a_same_title_tie_to_the_feature)
- `tmdb/spanish-title-keeps-listed-title-sets-english-title`: test_enricher.py (test_scraper_title_preserved_as_cache_key_and_english_title_set)
- `tmdb/spanish-title-names-the-film-over-top-result`: test_enricher.py (test_a_spanish_title_picks_the_film_it_names_over_tmdbs_top_result)
- `tmdb/stale-cache-and-tmdb-down-keeps-cached`: test_enricher.py (test_reenrichment_failure_preserves_cached_metadata)
- `tmdb/tv-movie-only-is-no-match`: test_enricher.py (test_tv_movies_never_match)
- `tmdb/tv-movie-skipped-for-the-film`: test_enricher.py (test_tv_movies_never_match)
- `tmdb-rank/no-exact-title-top-result-stands-in`: test_enricher.py (test_without_an_exact_title_the_top_result_stands_in)
- `tmdb-rank/provider-year-allows-one-year-either-side`: test_enricher.py (test_provider_year_allows_a_year_either_side_for_festival_premieres)
- `tmdb-rank/provider-year-picks-that-year`: test_enricher.py (test_provider_year_picks_the_film_from_that_year)
- `tmdb-rank/recency-window-admits-preview-not-announced`: test_enricher.py (test_recency_window_admits_a_preview_but_not_an_announced_film)
- `tmdb-rank/repertory-classic-keeps-tmdb-order`: test_enricher.py (test_repertory_classic_keeps_tmdb_order_without_a_recent_namesake)
- `tmdb-rank/same-title-tie-tries-recent-release-first`: test_enricher.py (test_same_title_tie_tries_a_recent_release_first_without_a_year)
- `tmdb-rank/spanish-first-run-window`: test_enricher.py (test_a_recent_namesake_long_out_in_spain_is_not_a_first_run)
- `tmdb-rank/tv-movie-alone-matches-nothing`: test_enricher.py (test_tv_movies_never_match)
- `tmdb-rank/tv-movie-never-matches`: test_enricher.py (test_tv_movies_never_match)
- `verdi/all-salas-unresolved-fails`: test_verdi_provider.py (test_fetch_skips_showtime_when_sala_lookup_fails)
- `verdi/cartellera-down`: test_verdi_provider.py (test_fetch_raises_when_cartellera_fetch_fails)
- `verdi/film-page-variants`: test_verdi_provider.py (test_extract_film_meta_handles_same_as_as_list, test_extract_film_meta_tolerates_json_ld_array_root, test_extract_film_meta_returns_none_when_no_ldjson, test_fetch_skips_a_film_whose_page_fails_and_reports_it)
- `verdi/one-slot-without-sala-is-left-out`: test_verdi_provider.py (test_fetch_leaves_out_a_showtime_without_a_sala_and_reports_it)
- `verdi/sala-map-any-session-in-slot`: test_verdi_provider.py (test_fetch_uses_cached_sala_from_any_session_in_the_slot)
- `verdi/sala-map-miss-falls-back-to-lookup`: test_verdi_provider.py (test_fetch_falls_back_to_lookup_for_sessions_absent_from_cache)
- `verdi/sala-map-skips-network`: test_verdi_provider.py (test_fetch_skips_network_when_session_is_in_cached_sala_map, test_cached_sala_map_extracts_session_ids_from_booking_urls)
- `verdi/same-film-on-several-pages`: test_verdi_provider.py (test_fetch_skips_a_film_whose_page_fails_and_reports_it)
- `verdi/slot-lookup-once-per-time`: test_verdi_provider.py (test_fetch_deduplicates_same_time_slot_sala_lookup)
- `verdi/slot-resolved-from-latest-session`: test_verdi_provider.py (test_a_slot_is_resolved_from_its_latest_session_not_one_that_has_started)
- `verdi/verdi-and-verdi-park-same-film`: test_verdi_provider.py (test_fetch_returns_vo_movie_with_booking_url, test_fetch_assigns_vp_cinema_key_for_letter_sala)
- `verdi/verdi-park-sala`: test_verdi_provider.py (test_fetch_assigns_vp_cinema_key_for_letter_sala, test_resolve_cinema_key_returns_vp_for_letter_sala)
- `verdi/vo-sessions-verdi-sala`: test_verdi_provider.py (test_fetch_returns_vo_movie_with_booking_url, test_resolve_cinema_key_returns_verdi_for_numeric_sala, test_is_vo_true_for_vo_prefix, test_is_vo_false_for_dubbed)
