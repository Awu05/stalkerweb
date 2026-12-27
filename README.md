# StalkerWeb

Self-hosted IPTV web app that replicates [Kodi's pvr.stalker](https://github.com/AlexELEC/pvr.stalker) functionality in a browser — no Kodi required.

[![Release](https://github.com/rangoDJ/stalkerweb/actions/workflows/release.yml/badge.svg)](https://github.com/rangoDJ/stalkerweb/actions/workflows/release.yml)
[![CI](https://github.com/rangoDJ/stalkerweb/actions/workflows/ci.yml/badge.svg)](https://github.com/rangoDJ/stalkerweb/actions/workflows/ci.yml)

---

## Features

- 🔌 **Full Stalker Middleware protocol** — handshake, token auth, keep-alive watchdog, idle session timeout that auto-renews while playback is streaming.
- 📺 **Dynamic Channel Grid** — with multi-line genre filtering, search, and keyboard number-jump.
- ❤️ **Favorites** — heart channels, organize them into custom drag-and-drop groups; in a collapsible Favorites section on the Channels page.
- 📅 **EPG Guide** — with scrollable timeline, configurable lookahead (6h–48h), and built-in player integration.
- 🔞 **Parental Lock** — toggleable filtering for adult content across all pages.
- 📱 **Android & Android TV Apps** — companion Kotlin/Compose app for phones and TVs, with auto-update and in-app crash reports.
- ▶️ **HLS.js Video Player** — HLS playback with auto-recovery, native fallback for MP4/TS, fullscreen, volume, and keyboard shortcuts (`Space` play/pause, `F` fullscreen, `M` mute, arrow keys channel surf).
- 🖼️ **Logo Matching** — automatic channel logo lookup via `iptv-org` with manual override support.
- 🔁 **STBEmu Backup Export/Import** — export a profile as a ready-to-import STBEmu JSON, or import an STBEmu backup file (including multi-profile files, with a picker) straight into StalkerWeb.
- 🎬 **VOD & Series** — a per-viewer Home with Continue Watching, My List, New Episodes and TMDB Trending rows, plus categories, search, seasons/episodes, favorites, and resumable progress.
- 📥 **Server-side Downloads** — save VOD titles to disk, with HLS-to-MP4 remuxing via ffmpeg.
- 💾 **Session Persistence** — auto-reconnects to portal on container restart; saved tokens per portal.
- 👤 **Multi-Profile** — save multiple portal connections and switch between them, each with its own genre filters.
- 🌐 **Multi-platform Docker** — `amd64` + `arm64` builds.
- 🛡️ **Security** — rate-limited auth endpoints, SSRF-guarded HLS proxy, input validation on all critical routes, structured logging.
- ✅ **Code Quality** — ESLint 9 flat config (backend + frontend), Prettier, 21 automated tests in CI.

## Quick Start (Docker)

```yaml
# docker-compose.yml
services:
  stalkerweb:
    # Builds from the cloned folder, so any changes you make are what runs.
    build: .
    image: ghcr.io/awu05/stalkerweb:local
    pull_policy: build   # always build; never pull a prebuilt image
    container_name: stalkerweb
    restart: unless-stopped
    ports:
      - "8983:8983"
    volumes:
      - ./data:/app/data
    environment:
      - NODE_ENV=production
      # Optional: minutes of inactivity before the portal session is torn
      # down (default 30). The timer is held off while a stream is playing,
      # so this is only the grace window after the last viewer disconnects.
      # This is the default; Settings → App Preferences can change it (or
      # turn it off) at runtime, and a value saved there takes precedence.
      # - IDLE_TIMEOUT_MINUTES=30
      # Optional: require a key to use StalkerWeb — set this before exposing
      # it to the internet. See "Access key" below.
      # - ACCESS_KEY=a-long-passphrase-only-you-know
```

```bash
docker compose up -d --build
```

Clone the repo first (`git clone https://github.com/Awu05/stalkerweb.git`) and run this inside it. The image is built on your machine from that folder, so the first start takes a few minutes, and any changes you make are what runs. Run the same command again after you `git pull` or edit the code.

Then open **http://localhost:8983** and use the **Setup** page to add a portal profile (URL, MAC, and optional advanced fields) and click **Connect**.

The container includes:
- **HEALTHCHECK** — pings `/api/health` every 30s; Docker marks unhealthy after 3 failures.
- **Graceful shutdown** — on `SIGTERM`, the portal session is destroyed before exit.

## Android App

Every release ships a mobile APK and a TV APK. The TV APK also works on Android
phones and tablets and selects the layout for the device. The two APKs have
different app IDs (`com.stalkerweb.android` and `com.stalkerweb.android.tv`).

- **Installation** — download `stalkerweb-mobile-<version>.apk` or
  `stalkerweb-tv-<version>.apk` from the [Releases](https://github.com/Awu05/stalkerweb/releases)
  page. The mobile APK requires Android 8.0 (API 26) or later. The TV APK
  works on phones, tablets and TVs with Android 7.1 (API 25) or later.
- **Fire TV** — both TV APKs require a device running Fire OS 6 or later.
  Fire OS 5 is below the minimum Android version, and Vega OS devices
  cannot install Android APKs. Check the model and software version under
  **Settings → My Fire TV → About**.
- **Setup** — point the app at your StalkerWeb server address; it can be changed
  later from the settings button on the channel list.
- **Portal connection** — portals are set up in the web UI. The app connects using
  the saved profiles it reads back from the server, with no manual portal/MAC entry
  and no portal credentials stored on the device.
- **Live TV** — channel list with search, genre chips, favorites, now/next EPG on
  each row, and a recently-watched row.
- **VOD & Series** — categories, search, seasons and episodes, and a prompt to play
  the next episode when one finishes.
- **Per-channel stream override** — pin a specific stream URL for a channel that
  won't play through the proxy.
- **Sleep timer**.
- **Genre filtering** — the active profile's disabled genres are applied to the
  channel and group lists, matching the web UI.
- **Auto-update** — checks GitHub Releases and installs the new APK in place.
- **Crash reports** — an uncaught crash is recorded and shown on the next launch
  with copy/share, so a failure on a TV across the room can be reported without
  needing `adb`.

**Phone and tablet only:** Google Cast and picture-in-picture.
**TV only:** leanback launcher entry, D-pad focus handling and overscan-safe padding.

## StalkerWeb Solo

Solo is the all-in-one Android app, for phone and TV. It runs its own copy of
the StalkerWeb server on the device, so there is no server to host: install it,
add your portal, and watch.

It is for one person. There are no viewers, nothing is synced between devices,
and the data stays on the device; uninstalling the app erases it.

- **Installation** — download `stalkerweb-solo_mobile-<version>.apk` (phone and
  tablet) or `stalkerweb-solo_tv-<version>.apk` (TV, phone and tablet) from the
  [Releases](https://github.com/Awu05/stalkerweb/releases) page. It installs
  next to the regular app and has the same Android version requirements
  (`com.stalkerweb.android.solo` and
  `com.stalkerweb.android.tv.solo`) and keeps its own data.
- **Setup** — add your portal in the app, the same details the web UI asks for.
- **Subtitles** — Wyzie needs your own key, which the app shows masked.
  OpenSubtitles needs your own login.
- **Casting** — needs Wi-Fi. A channel a Chromecast can't decode, such as
  MPEG-2, can't be cast.
- **Downloads** — saved to `Downloads/StalkerWeb`. A title that comes as HLS is
  saved as one `.ts` file.

Known limits:

- The server runs on Node 18, which no longer gets Node security fixes.
- It listens only on the device itself; on Wi-Fi, only the cast stream is
  reachable.
- It may not run on devices with 16 KB memory pages.
- The APK is about 38 MB larger than the regular app.

## VOD Home

The VOD page opens on a **Home** tab: Continue Watching, My List, New Episodes,
Recommended for You, Trending Movies, Trending Series, Recommended Anime,
Trending Anime, Trending K-Drama, Trending Korean Variety & Reality, Top Rated, and Recently Added. Each row loads on its own, so a
slow one (TMDB, New Episodes) never holds the others. The **Movies** and
**Series** tabs keep the category browser, search, sort and filters. Choose
**See all** in Home’s **My List** row to manage saved and completed titles.

Each viewer chooses which rows they see and their order in **Settings →
Viewers → My VOD home**; the phone and TV apps have the same card.

The Trending rows come from TMDB. The admin can set a TMDB API key or read access token in
**Settings → Playback → TMDB**; only TMDB's lists are fetched, and no portal
data is sent to TMDB. Without a key the Trending rows are hidden. The Android
app shows the status only - set the key on the website.

## Live buffer

Some providers' live streams stall or restart every minute or so: the
playlist stops for a few seconds, or the source resends the last 10–20
seconds and then races to catch up. Players show that as pauses or skips.

**Settings → App Preferences → Live Buffer** (or `LIVE_BUFFER_SECONDS`)
keeps live channels that many seconds behind live. While a channel plays,
StalkerWeb downloads each segment as soon as the source lists it and hands
them to players at normal speed, so a stall shorter than the buffer plays
through, and a burst after it refills the buffer instead of making players
jump ahead.

- 30 seconds suits most sources; up to 120.
- It uses memory while a channel plays: about 100 MB for 30 seconds of 4K.
- Live TV is that much behind live, and a channel starts on the oldest part
  of the source's window.
- Off (0) by default. Encrypted and fMP4 streams aren't buffered.

Look for `live-buffer` in the logs: `buffer ran dry` means a stall was
longer than the buffer.

## Recording live TV

Record what's on now, or book a programme from the guide. The server does the recording, so it carries on with every app closed. Recordings are listed on the **Recordings** page in the web app and the Android apps, and play there like a movie, with resume.

- **Record now:** the Record button in the live player. It records until the programme ends (the default), for 30 minutes, 1 or 2 hours, or until you stop it.
- **From the guide:** open a programme and choose **Record**. It starts 2 minutes early and runs 5 minutes over (Settings → Recordings).
- **Through the live buffer:** recordings go through it, so the provider's restarts and stalls don't stop a recording. A gap is a gap, not the end.
- **If the server restarts:** what was recorded is kept as "(part 1)", and the rest records as "(part 2)".
- **Where they go:** each recording is one `.ts` file, with no re-encoding, in `recordings/` in the data folder (or `RECORDINGS_DIR`).
  - Recordings are kept until you delete them.
  - A recording needs at least 1 GB free to start, and stops cleanly with what it has if the disk fills.
- **Your provider's stream limit:** Settings → Recordings → *Streams your provider allows at once* (1 by default). Watching, casting and recording all count.
  - A booking that would go over is refused, with what it clashes with.
  - Recording now while the limit is in use asks first.
- **StalkerWeb Solo:** the phone or TV records itself, and finished recordings go to **Downloads/StalkerWeb**. Solo's server must be running at the time. It keeps itself awake for a recording that's running or about to start, but on Android 12+ a booking far ahead may not wake it.

## Access key

Without an access key, anyone who can reach StalkerWeb can use it: watch on
your portal account, see and change your portal settings, and use the
playlists. That's fine on a home network. Before you make it reachable from the
internet (a Cloudflare tunnel, a port forward, a public reverse proxy), set
`ACCESS_KEY`:

```yaml
    environment:
      - ACCESS_KEY=a-long-passphrase-only-you-know
```

Use at least 12 characters. With it set:

- **Web UI:** asks for the key once per browser and stays signed in for a
  year (Sign out is at the bottom of the sidebar).
- **Android app:** enter the key in the app's **Access key** field, under the
  server address. The app sends it in a header; the stream and logo links it
  builds carry the playback token instead.
- **Playlists, guide, Stremio, Xtream:** the links on the Settings page include
  a token, such as `https://your-host/k/<token>/api/m3u`. Xtream players use
  the server address with any username, and the token as the password (shown on
  the Settings page as *Xtream Password*). The token only allows playback. Anyone
  with a link can watch, but can't open the settings or change the portal.

Changing `ACCESS_KEY` signs every browser out and stops every old link. After
20 wrong keys from one address in 15 minutes (or 200 from everywhere), signing
in with the key is refused for 15 minutes; links and signed-in browsers keep
working. With an access key, the log monitor (`/api/logs`) needs the key too,
unless `LOG_MONITOR_TOKEN` is set.

## Security

- **Access key** — Optional sign-in for the web UI and token-carrying links for players (see above).
- **Rate Limiting** — Auth endpoints are rate-limited to prevent brute-force attacks.
- **SSRF Protection** — The HLS proxy validates all proxied URLs match the connected portal domain.
- **Input Validation** — Express-validator middleware sanitizes channel IDs, URLs, and auth fields on all critical routes.
- **Structured Logging** — All backend operations log via a structured logger with severity levels, redacted tokens.
- **Container HEALTHCHECK** — Docker monitors the service health and restarts on failure.

---

## HLS Proxy

StalkerWeb includes a built-in HLS proxy that forwards stream requests to the portal on behalf of external clients (Jellyfin, VLC, etc.). All proxy URLs are SSRF-guarded against the connected portal domain.

| Endpoint | Description |
|---|---|
| `GET /proxy/stream/:channelId` | Proxy the master HLS playlist for a channel |
| `GET /proxy/hls?url=<encoded>` | Proxy an HLS sub-playlist |
| `GET /proxy/hls/seg/<encoded>.ts` | Proxy an HLS segment |

While any of these connections is open, the backend renews the idle-disconnect
timer on a 60-second heartbeat, so playback through **any** client (web,
Jellyfin, Kodi, VLC) keeps the portal session alive — including single,
long-lived stream pipes — and the session only tears down after the idle timeout
(Settings → App Preferences, default `IDLE_TIMEOUT_MINUTES`) once the last viewer
disconnects. Setting it to **Never** disables auto-disconnect.

---

## Live Log Monitor

The backend exposes its structured logs over HTTP so an external agent (Claude,
Antigravity, a dashboard, or plain `curl`) can watch them in real time. Every
log line is also kept in an in-memory ring buffer (last `LOG_BUFFER_SIZE` lines,
default 1000) so a fresh connection immediately gets recent history.

| Endpoint | Description |
|---|---|
| `GET /api/logs` | One-shot JSON snapshot of the buffer |
| `GET /api/logs/stream` | SSE stream — replays the buffer, then live-tails new lines |

Both accept query filters: `?level=info|warn|error|debug`, `?tag=<source>`,
`?since=<seq>` (only lines after a given sequence number), `?limit=<n>`. Each
record is `{ seq, ts, level, tag, msg }`. The SSE stream emits an `id:` per
event, so a client that drops can resume gap-free via the `Last-Event-ID`
header (or `?since=`).

**Access control** — these logs can contain the portal MAC, portal URL and
stream tokens, so the endpoint is **localhost-only by default**: it accepts
requests only from the same host/container unless `LOG_MONITOR_TOKEN` is set.
With a token, any source IP may connect by sending it as `?token=<token>` or
`Authorization: Bearer <token>`.

```bash
# Tail the live stream from the same host:
curl -N http://localhost:8983/api/logs/stream

# Only errors, with a token, from a remote agent:
curl -N -H "Authorization: Bearer $LOG_MONITOR_TOKEN" \
  "http://your-host:8983/api/logs/stream?level=error"
```

---

## Jellyfin Integration

StalkerWeb exposes an M3U playlist and an XMLTV guide feed that Jellyfin can consume directly.

### 1. Add M3U Tuner
Set the M3U URL to: `http://your-host:8983/api/m3u`

### 2. Add XMLTV Guide
Set the XMLTV URL to: `http://your-host:8983/api/xmltv`

The playlist and guide only include channels you haven't hidden: genres and
languages turned off under Settings → Genre Filters are left out, as are adult
channels unless Show Adult Content is on. Add `?all=1` to either URL to include
every channel.

Channels the portal has no guide data for get 6-hour placeholder blocks so they
still show in the guide. Add `?filler=none` to leave them out for a smaller,
faster import. The feed is gzip-compressed for clients that accept it and cached
between refreshes.

Each programme in the guide is tagged Movie, Sports, Kids or News when the
portal's category for it, or else its channel's genre, says so ("ENGLISH |
KIDS", "USA SPORTS", "UK | NEWS"…), so Jellyfin's Live TV → Programs page fills
its Movies, Sports, Kids and News rows. Channel names aren't guessed from,
placeholder blocks and adult channels are never tagged, and `?categories=none`
turns the tagging off (Jellyfin's guide provider settings also let you edit
which words count). After updating, run Refresh Guide in Jellyfin once.

Jellyfin's Live TV shows every channel in one list. Add `?prefix=1` to the M3U
URL to put the category in each channel's name ("Sports | ESPN"), so a channel's
category is visible and sorting by name keeps each category together.

### Categories, movies and series: Xtream Codes

StalkerWeb also answers as an Xtream Codes server, the account type most IPTV
players understand. Players that speak it show live TV, movies and series each
by category, the way the portal lays them out.

- **Server:** `http://your-host:8983`
- **Username / password:** anything; they aren't checked. With an
  [access key](#access-key), the password must be the *Xtream Password* from
  the Settings page.

In Jellyfin, install the community **Jellyfin Xtream** plugin (it comes from its
own plugin repository; see the plugin's README) and enter the server above.
Movies and series are browsed by category under Channels, and the plugin's
settings let you pick which categories to include. TiviMate, IPTV Smarters and
other Xtream players work the same way.

The same filters apply as for the M3U. Movie and series lists are read from the
portal one page at a time and cached for an hour, so the first visit to a large
category can take a while. Players that ask for every movie at once get what has
been read within 20 seconds; the rest is read in the background and appears on
their next refresh.

> **Upgrading from a build before channel ids moved to portal ids:** `tvg-id`
> values in the M3U changed, so Jellyfin (or Kodi) needs one guide refresh /
> tuner re-scan to re-map its channels. Stream URLs minted by older builds still
> resolve — the backend accepts the old ids — so existing recordings and
> bookmarks keep working. Favorites, and the Android app's stream overrides and
> watch history, migrate themselves on first run.

---

## Stremio

StalkerWeb is also a Stremio addon. Live TV, movies and series appear in
Stremio's Discover tab, each with the portal's categories in the genre
dropdown, and movies and series show up in Stremio's search.

1. In Stremio, open **Addons** and paste the addon link from the Settings page
   into the search box, such as `https://your-host:8443/stremio/manifest.json`.
   With an [access key](#access-key) it includes the token,
   `https://your-host/k/<token>/stremio/manifest.json`.
2. Click **Install**.

Stremio only installs addons over **HTTPS**, with one exception:
`http://127.0.0.1:8983/stremio/manifest.json` works when Stremio runs on the
same computer as StalkerWeb. For a TV, phone or another computer, serve
StalkerWeb over HTTPS in one of these ways:

- **A reverse proxy or tunnel you already run** (Caddy, nginx, Traefik, a
  Cloudflare tunnel) with a certificate for its domain. Install from that
  `https://` address. If it's reachable from the internet, set an
  [access key](#access-key) first.
- **Tailscale.** On the StalkerWeb host, `tailscale serve --bg 8983` gives it a
  trusted `https://<machine>.<tailnet>.ts.net` address, reachable from your
  other Tailscale devices. Install from
  `https://<machine>.<tailnet>.ts.net/stremio/manifest.json`.
- **StalkerWeb's built-in HTTPS.** Set `HTTPS_PORT` (e.g. `8443`), plus
  `HTTPS_CERT` and `HTTPS_KEY` pointing at a PEM certificate and key mounted
  into the container. HTTP keeps running on `PORT` as before. The certificate
  must be trusted by the device running Stremio; a self-signed one usually
  isn't, including the one StalkerWeb makes when you set only `HTTPS_PORT`.

```yaml
    environment:
      - HTTPS_PORT=8443
      - HTTPS_CERT=/app/data/tls/cert.pem
      - HTTPS_KEY=/app/data/tls/key.pem
    ports:
      - "8443:8443"
```

The streams are the same `/proxy` links as every other export, so the device
playing them must be able to reach StalkerWeb's address. The same filters
apply as for the M3U and Xtream.

---

## Watching in a moving Tesla

Tesla's browser stops normal video when the car leaves Park. **Canvas playback**
draws the picture itself instead, so passengers can keep watching. Turn it on
from the gear button in the player. The setting is kept per browser and is off
by default.

Open StalkerWeb over **HTTPS** in the car. Browsers only offer the video decoder
it needs (WebCodecs) on HTTPS pages. Over plain HTTP it falls back to a basic
540p picture. A reverse proxy, a tunnel or Tailscale works, and so does the
built-in HTTPS, which makes its own certificate:

```yaml
    environment:
      - HTTPS_PORT=8443
      # Optional: names or addresses to put in the certificate
      - HTTPS_HOSTS=tv.lan,192.168.1.50
    ports:
      - "8443:8443"
```

Then open `https://<server>:8443` and accept the certificate warning once. The
certificate is kept in the data folder. Signing in with an
[access key](#access-key) is separate for the HTTP and HTTPS addresses.

The server converts the video to 720p H.264 with FFmpeg while you watch, which
takes more CPU than normal playback. Up to four canvas streams run at once.

---

## Building from Source

```bash
# Install dependencies
cd backend && npm install
cd ../frontend && npm install

# Development
cd frontend && npm run dev     # UI at :5173
cd backend  && node server.js  # API at :8983

# Production build
cd frontend && npm run build
cd ..       && node backend/server.js
```

## License

MIT
