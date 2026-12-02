# Saved VOD lists, a daily refresh, and a smoother Series → All on Android

## Why

Series → All on the owner's portal is 7,000+ titles. The server keeps a
category's titles in memory for an hour, so after a restart or an hour the next
visit re-reads every category from the portal, a paced page at a time — minutes.
The Android app polls through those minutes, and on every batch (every 1.2 s)
rebuilds, re-sorts, re-filters and re-derives the filter choices for the whole
growing list on the main thread: it grows sluggish, unresponsive, and can crash.
Only Series → All shows it (the owner's report).

## Goals

- Opening Movies or Series (and their "All") is instant whenever the server has
  read the categories before, across restarts.
- The portal is read less: at most a full read a day, paced as now.
- The Android app stays responsive while a list is still being read.
- A manual "Refresh now".

## Non-goals

- Saving seasons, episodes or stream links (small, per show).
- Making the 24 h period configurable.

## Approaches

- **Serve the saved list immediately, refresh behind it (chosen).** Any age is
  served at once; past 24 h a background re-read starts and replaces it when
  complete. New portal titles show up a few minutes late; nothing is slow.
- **Use the saved list only while fresh (< 24 h).** Always current, but slow again
  once stale. Not chosen.

## Design (as approved)

### Server

- **Saved lists:** each category's complete title list (Movies and Series), on
  disk under `data/cache/vod/`, keyed by portal and MAC (another connection never
  sees this one's titles). Survives restarts. Only complete reads are saved.
- **Serving:** a saved list is served at once, whatever its age; the added "All"
  is built from them, so it is instant when its categories are saved.
  - Under 24 h: as is.
  - Over 24 h: served, and a background re-read starts; the new list replaces it
    only when complete; a re-read that fails part-way keeps the old one.
- **Daily job:** every 24 h, re-read every Movies and Series category in turn, at
  the existing paced speed, saving each as it completes. Runs only while the
  portal session is connected; an asleep server isn't woken — the job runs at the
  next wake. Saved lists are served meanwhile.
- **Refresh now:** starts the same full re-read at once (waking an asleep server:
  the user asked). A refresh already running isn't started twice.
- **Status** for the Settings card: titles saved per section, when the last full
  refresh finished, when the next is due, and while running, categories done of total.
- Solo runs the same code: lists saved on the device, the job runs while its
  server runs.

### Settings → Connection → "Movies & series" (web and Android, Solo too)

```
Movies & series
Saved: 12,340 movies, 6,921 series titles · refreshed 3 h ago · next in 21 h
[ Refresh now ]          (while running: "Refreshing 12 of 40 categories…")
```

### Android, Series → All

- Filtering, sorting and filter choices computed in the ViewModel off the main
  thread; only the latest result is kept (a slow one is dropped, not queued).
- Each batch adds only its new titles (a running set of ids), not a rebuild of
  the whole list.
- Sort keys (collation key + number chunks, date) worked out once per title.
- While a list is still being read, what's shown is updated at most every ~2 s,
  and once at the end; the "N titles" count keeps counting.
- Results unchanged: the existing sort/filter/options tests, plus a large-list
  equivalence test of the faster sort.

## Left to the builder

- File format and layout under `data/cache/vod/`, and the status endpoint's shape.
- How the job is scheduled (a timer checked against the last refresh time is enough).
- Exact wording and layout within the existing Settings styles.

## Addendum: live channels (approved)

Thousands of live channels are read from the portal on every connect and every
wake (ChannelManager keeps them only in memory, and a reload empties the list
and refills it page by page). Clients follow the growing list: Android
re-downloads and re-parses the whole list every 3 s while the server loads
(`followLoad`), the web on every progress event. Both make the Android app
slow and unresponsive while channels load (the web less so).

- **Server:** the last complete channel list and genres are saved with the VOD
  lists (same store, same portal+MAC folder) and served at once on connect or
  wake. A saved list 24 h old is read again behind it; the new list is built on
  the side and swapped in only when every page came back and it isn't empty. A
  manual refresh (`/api/channels?refresh=1`) does the same. The daily job and
  Refresh now include channels; the Settings card becomes "Movies, series &
  channels" and counts channels too.
- **Android:** while the server is still loading (first ever load, or another
  portal), poll the cheap `/api/channels/progress`, and download the list when
  loading ends — or at most every ~10 s meanwhile. The flaky-channel count is
  worked out once per change, not on every read.
- **Web:** while loading, re-fetch the list at most every ~10 s, and once at the end.

## Addendum: refresh status, "Updating…" notes, failure notifications (approved)

- **Server** tracks what is being read again right now (the channel list,
  VOD categories) and the last failure (what, why, when) — a re-read that
  throws, stops part-way, or comes back empty where a list was saved. A later
  successful re-read of the same list clears it. Reported in `/api/vod/cache`
  (`refreshing`, `lastError`), `/api/channels/progress` (`refreshing`) and
  `/api/vod/listing` (`refreshing`, for the category or any category of an
  added "All").
- **Pages:** Live TV shows "Updating channels…" while the list is re-read behind
  the saved one, and reloads it when done; Movies/Series show "Updating…" while
  the shown listing is, checking every ~10 s, and reload when done.
- **Settings card:** "Updating N categories…" for single re-reads; a red "Last
  refresh failed 2 h ago: Series → Reality: portal timeout" until cleared.
- **Notification:** an in-app toast (web and Android) for a failure not seen
  before on this device ("Couldn't refresh the Series list: … Showing the saved
  one."), once per device; a failure while the app was closed shows on next
  open. Solo also posts an Android system notification (its server and job run
  on the device).

## Addendum: retry failed lists, rate-limit slowdown, cleanup on delete (approved)

- **Every failure kept:** the tracker keeps each list that failed (channels, a
  Movies/Series category) with its reason, per connection, until it reads fine.
  The card says "N lists failed: A, B, C (+n more)" and offers **Retry failed
  (N)** beside Refresh now: a pass over only those lists ("Retrying x of y
  lists…"), waking the server like Refresh now; lists read fine are left alone.
- **HTTP 429 (rate-limited):** in a pass or a retry, a list the portal throttled
  is tried once more after 60 s; throttled again, it's marked failed and every
  following list waits 60 s first, for the rest of that pass. A part-way read
  keeps the portal's reason (not "stopped part-way") so a 429 is recognised.
- **Deleting a connection** (Settings) deletes its saved lists (its portal+MAC
  folder), unless another saved connection has the same portal and MAC.
- Not changed: the combined "All" stays keyed by portal (the owner's call).
