# VOD Home: rows like a streaming app (Continue Watching, Recommended, Trending…)

## Why

VOD today opens on a category's grid (e.g. All: 9,582 series), with Recently
watched and My List as two big-poster rows above it. There's nothing that
helps you find what to watch next. The owner wants a home made of rows, like
the streaming apps they use (their reference: Continue Watching, New Episodes,
Recommended Anime, Trending Anime, Recommended for You, Trending Movies,
Trending Series, Top Rated, each row re-orderable and switchable in Settings).

## Goals

- A **Home** in VOD: rows only, movies and series mixed, each row scrolling
  sideways. On web, Android phone and Android TV.
- Rows: Continue Watching, My List, New Episodes, Recommended for You,
  Trending Movies, Trending Series, Recommended Anime, Trending Anime, Top
  Rated, Recently Added, Recently Watched.
- Each viewer orders their rows and turns each on or off in Settings.
- "Trending" is real: TMDB's trending lists, matched to the portal's titles.
  The owner has a TMDB API key.

## Non-goals

- Recommendations from other viewers' watching (collaborative filtering).
- Live TV rows.
- TMDB posters, descriptions or trailers replacing the portal's.
- Notifications for new episodes.
- Configurable row sizes or item counts.

## Anti-goals (a failure even if it works)

- VOD opening slower than it does now, or Home waiting on its slowest row.
- More load on the portal that brings back the HTTP 429 rate limits (the
  owner's portal already throttles).
- Any viewer data (what anyone watched) sent to TMDB.
- Android sluggish again (it struggled with whole-catalogue lists before).

## Approaches

- **The server builds each row; the apps draw them (chosen).** The server
  scores the saved catalogue (vod/VodListStore) against the viewer's history,
  My List and finished titles, and matches TMDB's trending to portal titles.
  Each row is its own request, so a slow row (TMDB, New Episodes) never holds
  up the others. Logic written once; Android stays light.
- **Each app builds the rows.** Logic twice (JS and Kotlin), and Android would
  load the whole catalogue: the thing that made it sluggish. Not chosen.
- **One request returning every row.** Simpler, but Home waits on the slowest
  row. Not chosen.

TMDB for Trending was chosen over approximating it from "recently added and
well rated" (that isn't trending).

## Design

### Layout (decided with the owner)

VOD gets three tabs across the top: **Home | Movies | Series**.

```
┌ VOD ─[ ⌂ Home ][ Movies ][ Series ]──────────────────── 🔍 ┐
│ Continue Watching   ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ →                    │
│ My List   See all   ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ →                    │
│ New Episodes        ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ →                    │
│ Recommended for You ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ →                    │
└───────────────────────────────────────────────────────────┘
```

- **Home** has no category list: rows get the full width. Posters in rows are
  smaller than today's (about 9–10 across a 1440 px wide content area, against
  5 now), with arrows at each end on web.
- **Movies / Series** are today's VOD for that kind, unchanged inside: category
  list, filters, sorting, grid. The Movies/Series switch and My List leave the
  category panel. Recently watched and My List rows leave All (they're Home rows now).
- **My List** is a Home row; its **See all** opens the full list (To watch and
  Completed, movies and series together), as a view with a back to Home.
- Search on Home searches movies and series together (the saved catalogue),
  results as a grid. Movies/Series keep their own search.
- A tile does what it does today: a show opens its seasons (at the episode
  Continue would play), a movie its details; the bookmark and watched marks
  stay.
- VOD remembers the last tab; first open is Home.
- Android: the same three tabs; rows are horizontal lists. On TV, Home opens
  with focus on the first row's first tile, D-pad up/down between rows.

### Rows

Each row: up to 40 titles; hidden when empty (no history yet → no
Recommended). Every row respects the viewer's filters (hidden VOD
categories, Show Adult). Each item carries its kind (movie/series) and,
where it has one, a line under the title (e.g. "S2 · E5 new").

| Row | What's in it |
|-----|-------------|
| Continue Watching | Movies and episodes stopped part-way (resume points), newest first; a show once, at its latest. *(Builder's call: resume points only, not "next episode" of a finished one: that's New Episodes' and the show page's job.)* |
| My List | To watch, newest first. See all → the full list. |
| New Episodes | Shows the viewer has watched or saved whose episode count grew in the last 14 days and whose newest episode they haven't watched. Newest change first. |
| Recommended for You | Unseen titles scored against the viewer's taste (below). |
| Trending Movies / Trending Series | TMDB's trending this week, matched to the portal, in TMDB's order. |
| Recommended Anime | Recommended for You, among anime only. |
| Trending Anime | TMDB's most popular Japanese animation (movies and TV), matched to the portal. |
| Top Rated | IMDb rating ≥ 7, highest first (newer first on ties), excluding finished titles. |
| Recently Added | Newest on the portal (the portal's `added` date). |
| Recently Watched | Today's Recently watched (history), as a row. |

**Default order** (a viewer who hasn't changed it): Continue Watching, My
List, New Episodes, Recommended for You, Trending Movies, Trending Series,
Recommended Anime, Trending Anime, Top Rated, Recently Added, Recently
Watched — all on. A row added in a later version joins at the end, on.

### Recommended for You

Content-based, from data the portal already sends with each title (genres,
director, actors, year, IMDb rating):

- **Taste:** the viewer's titles on this portal: finished and My List (weight
  2), history and resume points (weight 1). Count their genres, directors,
  actors and portal categories, weighted.
- **Score** each title the viewer hasn't finished, isn't watching and hasn't
  saved: shared genres, director and actors (weighted by how much they figure in
  the taste), plus a little for rating and for being recent.
- *(Builder's call)* Categories weigh heavily: the owner's portal groups by
  language and service (ENGLISH TV SHOWS, FRENCH TV SHOWS, KOREAN ENGLISH DUB…),
  so a title from a category the viewer never watches from is ranked well below
  one from a category they do, which keeps other languages out of the row.
- Ties and a thin taste (only one or two titles watched) fall back to rating.
- Movies and series together.

### Anime

A title is anime when TMDB says so (animation, original language Japanese) or,
for titles TMDB didn't match, when its portal category or a genre has "anime"
in its name. "Animation" alone isn't anime (Futurama, South Park).

### TMDB

- **Key:** one for the server, set in Settings → Playback (admin only). It is
  never sent back to the apps (settings answer only whether one is set). Both a
  v3 API key and a v4 read access token work. With no key, the TMDB rows
  (Trending Movies, Trending Series, Trending Anime) aren't shown, and anime is
  told by the portal's names only.
- **What's asked:** TMDB's lists only (trending movies and TV this week, and
  popular Japanese animation), a few pages each, once a day, cached on disk.
  Nothing about viewers leaves the server; matching to the portal is local.
- **Matching:** portal names are normalised (case, punctuation, accents, and
  the portal's tags like "EN -", "|EN|", "4K", "HD", "[MULTI]", a trailing
  "(2021)") and compared to TMDB's title and original title; when both sides
  have a year, they must be within a year of each other. Titles the portal
  doesn't have are left out.

### New Episodes

- Which shows: series in the viewer's history or My List (on this portal), up to
  30 most recent.
- Once a day, while the server is connected (never waking it), each show's
  seasons and episodes are read, one show at a time, paced as VOD reads are,
  with the rate-limit pause and slowdown the saved lists' refresh uses. On a
  portal whose series carry their episode list in the title itself, that list is
  used and nothing is read.
- Per show, kept on disk with the connection's saved lists: the newest episode
  (`{ season, episode }`) and when it last advanced. A show is new for 14 days
  after its newest episode advances. *(Builder's call)* The first check of a
  show only records its newest episode: nothing is "new" until a later check
  sees it advance.
- The line under the tile: the newest episode (e.g. "S2 · E5 new").

### Settings

- **My VOD home** card, per viewer (Settings → Viewers, beside "My playback"):
  one line per row with a drag handle (web), ↑ ↓ buttons (web, phone and TV)
  and an on/off switch, like the owner's reference. Saved with the viewer
  (`homeRows`: ordered `[{ id, on }]`). On Android the card is in Settings →
  Viewers → My VOD home.
- **TMDB** card (Settings → Playback, beside Subtitles; admin only): the key,
  and whether TMDB accepted it. Shared by every viewer, like the subtitle keys.
  On Android the card shows the status only; the key is set on the website.

### Server API (shape; names are the builder's)

- The rows for the asking viewer, in their order, on only: ids and titles, no
  items.
- One row's items: tile fields as the listing sends them, plus kind and the
  line under the title.
- Home search across movies and series.
- The viewer's row order and switches: read and save.
- The TMDB key: save (admin), and whether one is set and accepted.

## Constraints

- *(Builder's call)* Home works while the server is asleep: its rows come from
  the last connection's saved lists and the viewer's watch data, so opening Home
  doesn't wake the server (playing a tile does, as today).
- Rows come from the saved lists, not the portal. Until a category has been
  saved, its titles aren't in any row (the daily refresh fills them in).
- A Home request reads nothing from the portal. Only New Episodes' daily check
  reads the portal, slowly.
- Each viewer's rows are their own (history, My List, filters).
- Lists in memory per row are capped (40) so Android never receives a
  catalogue-sized list.

## Left to the builder

- Endpoint names, file layout, and how the catalogue index is cached and
  invalidated when a saved list changes.
- Scoring weights and exact thresholds beyond those above.
- Tile sizes per screen width, and the web arrows' behaviour.
- How many TMDB pages to read per list.
