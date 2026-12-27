'use strict';

// When stdout/stderr are pipes (Docker, CI) Node.js may buffer writes and
// drop them on crash. Force synchronous (blocking) I/O so every console.log
// line appears immediately in `docker logs`.
if (process.stdout._handle?.setBlocking) process.stdout._handle.setBlocking(true);
if (process.stderr._handle?.setBlocking) process.stderr._handle.setBlocking(true);

// Prefer IPv4 when resolving hostnames. Many logo/stream CDNs publish AAAA
// records that are unroutable from inside a Docker container, causing a
// multi-second connect hang then failure. ipv4first makes Node try the A
// record first. (Node 18+.)
try { require('dns').setDefaultResultOrder('ipv4first'); } catch { /* older Node */ }

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const path = require('path');
const fs = require('fs');
const config = require('./config');

// Ensure data directories exist
fs.mkdirSync(config.dataDir, { recursive: true });
fs.mkdirSync(config.cacheDir, { recursive: true });
// Made at the start, so its disk's free space can be told before the first recording.
try { fs.mkdirSync(config.recordingsDir, { recursive: true }); } catch (e) { require('./logger').warn('server', `recordings folder: ${e.message}`); }

const app = express();

// Trust the first reverse-proxy hop (Caddy / nginx / Traefik).
// Without this, req.protocol is always 'http' even behind HTTPS termination,
// which causes rewriteM3u8() to emit http:// proxy URLs that the browser
// blocks as mixed content when the public URL is served over HTTPS.
app.set('trust proxy', 1);

// Optional access key (ACCESS_KEY) — see lib/access.js. Its middleware runs
// after the request log (so refused requests are logged) and before any route.
const access = require('./lib/access').createAccess({
  key: config.accessKey,
  logToken: !!process.env.LOG_MONITOR_TOKEN,
});

// ── Middleware ─────────────────────────────────────────────────────────────
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: false,
  // With the built-in HTTPS listener, HTTP stays up on another port of the same
  // host. HSTS is per host, not per port, so a browser that saw it over HTTPS
  // would force HTTPS onto the HTTP port and break it.
  strictTransportSecurity: config.httpsPort ? false : undefined,
}));
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

// ── Shared application state (single active session) ──────────────────────
const appState = {
  // Lists being read again behind their saved copies, and the last that failed
  // (vod/RefreshTracker): one for the server, outliving connections.
  listRefresh: new (require('./vod/RefreshTracker').RefreshTracker)(),
  client: null,
  sessionManager: null,
  channelManager: null,
  guideManager: null,
  vodManager: null,
  identity: null,
};

// ── Health check ───────────────────────────────────────────────────────────
// In Solo a ?nonce= gets a proof that this server holds the access key
// (routes/solo.js), for the app to check before it sends the key here.
app.get('/api/health', (req, res) => {
  const proof = config.solo ? require('./routes/solo').healthProof(config.accessKey, req.query.nonce) : null;
  res.json({
    status: 'ok',
    connected: !!(appState.sessionManager?.isAuthenticated()),
    version: config.version || require('./package.json').version,
    ...(proof ? { proof } : {}),
  });
});

// ── API Routes ─────────────────────────────────────────────────────────────
// auth module exports { authRoutes, connectPortal } so server can call
// connectPortal() directly at startup without a mock HTTP request.
const LogoManager = require('./logos/LogoManager');
const logoManager = new LogoManager(config.dataDir);
logoManager.ensureLoadedBackground();

const FavoritesManager = require('./favorites/FavoritesManager');
const favoritesManager = new FavoritesManager(config.dataDir);

const ProfilesManager = require('./profiles/ProfilesManager');
const profilesManager = new ProfilesManager(config.dataDir);

const exportSettingsCache = new (require('./cache/CacheManager'))(config.dataDir);
const savedVodConnection = require('./lib/portalSession').wakeTarget(exportSettingsCache.load());
if (savedVodConnection) {
  const { VodListStore } = require('./vod/VodListStore');
  const portal = VodListStore.normalizePortal(savedVodConnection.portal);
  appState.sleepingVodStore = new VodListStore(path.join(config.dataDir, 'cache', 'vod'), portal, savedVodConnection.mac);
}

// Viewers: each person's favorites and channel filters (viewers/ViewersManager.js).
// On the first start after the upgrade, the Default viewer takes over what was
// shared: the favorites and the active profile's hidden genres and
// languages. The old files and fields are left in place.
const ViewersManager = require('./viewers/ViewersManager');
const viewersManager = new ViewersManager(config.dataDir);
{
  const legacy = profilesManager.getActive();
  viewersManager.ensureInitialized({
    favorites:         favoritesManager.getRaw(),
    disabledGenres:    legacy?.disabledGenres,
    disabledLanguages: legacy?.disabledLanguages,
  });
}
const viewerContext = require('./lib/viewerContext').createViewerContext(viewersManager);

// Settings → Activity: who's watching what (lib/activity.js, routes/activity.js).
appState.viewers  = viewersManager;
appState.activity = new (require('./lib/activity').ActivityTracker)();
// What each viewer watched on the VOD page (viewers/WatchStore.js). On first
// start the old shared Continue Watching list goes to the default viewer.
const watchStore = new (require('./viewers/WatchStore'))(config.dataDir);
// A data folder that can't be written isn't a reason not to start.
try { watchStore.importLegacy(viewersManager.getDefault().id); } catch (e) { require('./logger').warn('server', `Continue Watching import skipped: ${e.message}`); }

// Filter applied to the exports, the Xtream API, the Stremio addon and the VOD
// categories: the current viewer's hidden genres and languages, plus adult
// channels unless that viewer shows them (lib/viewerFilters.js).
require('./lib/viewerFilters').installViewerFilters(appState, { viewers: viewersManager, context: viewerContext });
// Live delay buffer (routes/proxy.js, lib/liveBuffer.js): seconds held ahead of
// players on live channels, 0 = off. Saved in Settings, else LIVE_BUFFER_SECONDS.
appState.getLiveBufferSeconds = () => exportSettingsCache.load()?.live_buffer_seconds ?? config.liveBufferSeconds;

const { authRoutes, connectPortal, disconnectSession, currentProfileId } = require('./routes/auth')(appState, config);

// ── Idle auto-disconnect ───────────────────────────────────────────────────
// Tear down the session after the idle timeout of no stream/proxy activity.
const log = require('./logger');

// ── HTTP request logger ────────────────────────────────────────────────────
// Classifies each request so the console shows what actually matters:
//   • errors (4xx/5xx)            → always, as warn/error
//   • real API calls + stream     → info (visible at the default level)
//   • high-frequency / SSE / poll  → debug only
//   • health probes, SPA shell,    → never logged on success (pure flood —
//     static assets                  this was the "GET / 200" noise)
const QUIET_EXACT  = new Set(['/', '/index.html', '/status', '/favicon.ico', '/api/health']);
const QUIET_PREFIX = ['/api/channels/progress', '/api/channels/events', '/api/logs', '/assets/'];
const STATIC_EXT   = /\.(js|mjs|css|png|jpe?g|gif|svg|ico|woff2?|ttf|map|webmanifest|txt)$/i;

function httpLogLevel(path, status) {
  if (status >= 500) return 'error';
  if (status >= 400) return 'warn';
  if (QUIET_EXACT.has(path) || STATIC_EXT.test(path)) return null;           // skip on success
  if (path.startsWith('/proxy/hls') ||                                       // segments/sub-playlists
      QUIET_PREFIX.some(p => path.startsWith(p))) return 'debug';
  return 'info';                                                             // API + stream starts
}

app.use((req, res, next) => {
  const start = Date.now();
  // Snapshot req.url NOW — Express strips the sub-router mount prefix (/proxy)
  // from req.url before calling the route handler, so reading it inside the
  // 'finish' callback would give "/hls?…" instead of "/proxy/hls?…", breaking
  // the httpLogLevel quiet-path check and causing HLS playlist poll spam at INFO.
  // Keep access tokens out of the log: the /k/<token> link prefix, and the
  // password Xtream players send. The level is judged on the path without
  // the prefix, as it is routed.
  const routed = req.url.replace(/^\/k\/[^/?#]+/i, '') || '/';
  const hide = (u) => u
    .replace(/([?&]password=)[^&]*/i, '$1***')
    .replace(/^\/(live|movie|series)\/([^/]+)\/[^/]+(?=\/|$)/i, '/$1/$2/***');
  const url = (routed === req.url ? '' : '/k/***') + hide(routed);
  res.on('finish', () => {
    const path  = routed.split('?')[0];
    const level = httpLogLevel(path, res.statusCode);
    if (!level) return;
    const ms = Date.now() - start;
    log[level]('http', `${req.method.padEnd(4)} ${url}  ${res.statusCode}  ${ms}ms`);
  });
  next();
});

app.use(access.stripPrefix);
// Solo: what comes in on the cast listener hands out links under its cast
// token, not the share token (lib/soloCast.js).
const soloCast = require('./lib/soloCast');
app.use(soloCast.lanLinks);
// Which viewer each request is for — after the access prefix (links look like
// /k/<token>/v/<viewer>/…) and before the gate, which checks the stripped path.
app.use(viewerContext.middleware);
app.use('/api/access', access.routes());
app.use(access.gate);
// A link naming a deleted viewer is refused (after the gate, so strangers learn nothing).
app.use(viewerContext.refuseDeletedLinks);

// Timeout comes from IDLE_TIMEOUT_MINUTES, overridden by a value saved on the
// Settings page (see routes/settings.js). 0 = never auto-disconnect.
const { parseIdleMinutes, parseIdleEnv } = require('./lib/idleTimeout');
const envIdle          = parseIdleEnv(process.env.IDLE_TIMEOUT_MINUTES);
if (envIdle.warning) log.warn('server', envIdle.warning);
const envIdleMinutes   = envIdle.minutes;
const savedIdleMinutes = parseIdleMinutes(
  new (require('./cache/CacheManager'))(config.dataDir).load()?.idle_timeout_minutes, null);

// The idle disconnect, the wake (asleep: the next use reconnects to the last
// portal that worked) and the startup auto-connect — lib/portalSession.js.
appState.connectPortal = connectPortal;
appState.idleTimeoutDefaultMinutes = envIdleMinutes;
const portalSession = require('./lib/portalSession').installPortalSession(appState, {
  dataDir: config.dataDir,
  idleTimeoutMs: (savedIdleMinutes ?? envIdleMinutes) * 60 * 1000,
});

// Attach a heartbeat to a long-lived proxy response so the idle-disconnect timer
// keeps resetting for as long as playback is actually flowing — independent of
// the player (web, Kodi, Jellyfin, VLC). Touches immediately, then every 60s
// while the connection is open, and once more on close so the 30-min grace
// window starts from the moment the last viewer leaves.
const STREAM_HEARTBEAT_MS = 60 * 1000;
appState.attachStreamHeartbeat = function attachStreamHeartbeat(req, res) {
  appState.activeStreams++;
  appState.touchActivity();
  const hb = setInterval(() => appState.touchActivity(), STREAM_HEARTBEAT_MS);
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    clearInterval(hb);
    appState.activeStreams = Math.max(0, appState.activeStreams - 1);
    appState.touchActivity();
  };
  res.on('close', end);
  res.on('finish', end);
};

// ── Periodic state summary ─────────────────────────────────────────────────
// One-line snapshot of what the server is actually doing — but logged ONLY when
// it changes. An idle box stays silent; a connect, channel load, or stream
// start/stop surfaces immediately. This is the "what is happening" line you can
// scan for even when no requests are flowing.
let _lastSummary = '';
function logStateSummary() {
  const connected = !!appState.sessionManager?.isAuthenticated();
  if (!connected) {
    if (_lastSummary !== 'disconnected') { _lastSummary = 'disconnected'; log.info('state', 'portal disconnected'); }
    return;
  }
  let portal = '?';
  try { portal = new URL(appState.client.getBasePath()).host; } catch { /* ignore */ }
  const prog     = appState.channelManager?.getProgress?.() || {};
  const channels = appState.channelManager?.getChannels?.().length ?? 0;
  const loading  = prog.loading ? ` (loading ${prog.page}/${prog.totalPages})` : '';
  const streams  = appState.activeStreams || 0;
  const summary  = `portal=${portal} channels=${channels}${loading} streams=${streams}`;
  if (summary !== _lastSummary) { _lastSummary = summary; log.info('state', summary); }
}
const _summaryTimer = setInterval(logStateSummary, 10_000);
if (_summaryTimer.unref) _summaryTimer.unref();

// Skip intro / credits: each show's IMDb match, kept on disk (lib/skipSegments.js).
const skipSegments = new (require('./lib/skipSegments').SkipSegments)(path.join(config.dataDir, 'skip-matches.json'));
// Online subtitles: Wyzie Subs or OpenSubtitles, with the keys from Settings → Playback.
const subtitles = new (require('./lib/subtitles').Subtitles)(path.join(config.dataDir, 'subtitles'), {
  userAgent: `StalkerWeb v${config.version || require('./package.json').version}`,
  // Read from config.json at most once a second — a lookup asks many times —
  // so a change in Settings counts within a second.
  settings: (() => {
    let kept = null;
    let at = 0;
    return () => {
      if (kept && Date.now() - at < 1000) return kept;
      const s = exportSettingsCache.load() || {};
      kept = { provider: s.subtitle_provider || 'wyzie', wyzieKey: s.wyzie_api_key || '', wyzieSources: s.wyzie_sources, apiKey: s.opensubtitles_api_key || '', username: s.opensubtitles_username || '', password: s.opensubtitles_password || '', languages: s.subtitle_languages || 'en' };
      at = Date.now();
      return kept;
    };
  })(),
});
const vodRoutes    = require('./routes/vod')(appState, config, { watchStore, skipSegments, subtitles });

// VOD Home (routes/vodHome.js, vod/home/*): TMDB's daily lists, the New Episodes
// check and each viewer's row order. Built from the saved lists, so Home answers
// while the portal is asleep.
const { Tmdb } = require('./vod/home/Tmdb');
const tmdb = new Tmdb({
  file: path.join(config.dataDir, 'cache', 'tmdb.json'),
  key: () => exportSettingsCache.load()?.tmdb_api_key || '',
});
const { Anilist } = require('./vod/home/Anilist');
const anilist = new Anilist({ file: path.join(config.dataDir, 'cache', 'anilist.json') });
// Genres, ratings and countries the portal leaves out, from AniList (anime) and TMDB (vod/MetaEnricher.js).
appState.vodMeta = new (require('./vod/MetaEnricher').MetaEnricher)({ appState, tmdb, anilist, file: path.join(config.dataDir, 'cache', 'vod-meta.json') });
appState.vodMeta.setSchedule(require('./lib/schedule').scheduleOf(exportSettingsCache.load()).details);
appState.vodMeta.start();
const newEpisodes = new (require('./vod/home/NewEpisodes').NewEpisodes)({ appState, watchStore });
appState.newEpisodes = newEpisodes;
newEpisodes.setSchedule(require('./lib/schedule').scheduleOf(exportSettingsCache.load()).newEpisodes);
const vodHomeRoutes = require('./routes/vodHome')(appState, { watchStore, tmdb, newEpisodes, anilist });

const DownloadManager = require('./downloads/DownloadManager');
const downloadsCache = new (require('./cache/CacheManager'))(config.dataDir);
const downloadManager = new DownloadManager(appState, () => downloadsCache.load()?.download_dir || config.downloadDir);
const downloadsRoutes = require('./routes/downloads')(downloadManager, appState);

const channelRoutes = require('./routes/channels')(appState);
const epgRoutes = require('./routes/epg')(appState);
// This server pulling its own /proxy/stream (the cast packager, canvas playback, a format probe):
// under the share token, with a user agent of its own — so Settings → Activity
// can leave these out without guessing (a real FFmpeg-based player on this
// machine still shows).
appState.internalUA = `StalkerWeb-internal/${require('crypto').randomBytes(8).toString('hex')}`;
log.hide(access.shareToken);
appState.selfUrl = (path) => `http://127.0.0.1:${config.port}${access.shareToken ? `/k/${access.shareToken}` : ''}${path}`;
const selfStreamUrl = (id) => appState.selfUrl(`/proxy/stream/${encodeURIComponent(id)}`);

// Cast devices: links under the playback-only share token, and live channels
// cut into HLS while they're cast (the segmenter reading this server's own
// /proxy/stream, under the same token — no FFmpeg needed).
appState.shareToken = access.shareToken;
{
  const { CastHls } = require('./stalker/CastHls');
  appState.castHls = new CastHls({ inputUrlFor: selfStreamUrl, userAgent: appState.internalUA,
    windowSize: config.castWindow, maxSessions: config.castMaxSessions, maxPieceBytes: config.castMaxPieceBytes });
}
// Live TV recordings: booked in recordings.json, made by reading this server's
// own /proxy/stream (the live buffer and restart smoother included), written
// as .ts files to the recordings folder (recordings/).
{
  const RecordingStore = require('./recordings/RecordingStore');
  const { RecordingScheduler } = require('./recordings/RecordingScheduler');
  appState.recordingStore = new RecordingStore(config.dataDir);
  appState.recordings = new RecordingScheduler({
    store: appState.recordingStore, urlFor: selfStreamUrl, dirFor: () => config.recordingsDir,
    userAgent: appState.internalUA, timeZone: process.env.TZ || undefined,
  });
  appState.recordings.run().catch((e) => log.error('recordings', `couldn't start: ${e.message}`));
}
// A channel's format in a line, for the log when a device can't decode it
// (probing this server's own /proxy/stream, as the cast packager reads it).
// Without FFmpeg: the stream types the cast packager read, if it's being cast.
appState.describeChannel = async (id) => {
  const ffmpegSvc = require('./stalker/FfmpegService');
  if (!ffmpegSvc.isAvailable()) {
    const c = appState.castHls.codecsOf(id);
    const hex = (t) => (t == null ? 'none' : `0x${t.toString(16).padStart(2, '0')}`);
    return c && (c.videoType != null || c.audioType != null) ? `stream types video ${hex(c.videoType)} audio ${hex(c.audioType)}` : null;
  }
  const probe = await ffmpegSvc.probeCodecs(selfStreamUrl(id), { 'User-Agent': appState.internalUA });
  return probe?.describe ?? null;
};
const streamRoutes = require('./routes/stream')(appState, config);
const settingsRoutes = require('./routes/settings')(config, appState, access);
const proxyRoutes = require('./routes/proxy')(appState, { secret: require('./lib/proxySecret').loadProxySecret(config.dataDir) });
const m3uRoutes = require('./routes/m3u')(appState, logoManager);
const xspfRoutes = require('./routes/xspf')(appState, logoManager);
const xmltvRoutes = require('./routes/xmltv')(appState);
const logosRoutes     = require('./routes/logos')(logoManager, appState);
const favoritesRoutes = require('./routes/favorites')(viewersManager, appState);
const viewersRoutes   = require('./routes/viewers')(viewersManager);
// A deleted connection's saved lists go too — not the one in use: the session's
// store, or the last connection's (the tracker's scope), which a wake goes back to.
const profilesRoutes  = require('./routes/profiles')(profilesManager, {
  savedListsDir: path.join(config.dataDir, 'cache', 'vod'),
  // Deleting the connection you are on disconnects you from it.
  onDeleted: (gone) => { if (gone?.id && currentProfileId() === gone.id) disconnectSession(); },
  inUse: (folder) => [appState.vodManager?.store?.dir, appState.listRefresh?.scope]
    .some((d) => d && path.resolve(d) === path.resolve(folder)),
});
const exportRoutes    = require('./routes/export')(config);
const devicePresetsRoutes = require('./routes/devicePresets')(config.dataDir);
const logsRoutes      = require('./routes/logs');
const XtreamIdStore   = require('./lib/XtreamIdStore');
const xtreamIdStore   = new XtreamIdStore(path.join(config.dataDir, 'xtream-episodes.json'));
// One catalog for the Xtream API and the Stremio addon, so they share filters
// and caches (lib/catalog.js).
const catalog         = require('./lib/catalog').createCatalog(appState, { logoManager, idStore: xtreamIdStore });
appState.catalog = catalog;   // titles for Settings → Activity
const xtreamRoutes    = require('./routes/xtream')(appState, {
  proxyRouter: proxyRoutes,
  m3uRouter:   m3uRoutes,
  xmltvRouter: xmltvRoutes,
  catalog,
});
const stremioRoutes   = require('./routes/stremio')(appState, {
  catalog,
  version: require('./package.json').version,
});

app.use('/api/auth', authRoutes);
// Before /api/vod: a request for /api/vod/home must reach its own router.
app.use('/api/vod/home', vodHomeRoutes);
app.use('/api/vod', vodRoutes);
app.use('/api/downloads', downloadsRoutes);
// Who owns a recording, and the channels (a recording's genre, for the viewer's filters): recordings/visibility.js.
const { cachedFreeBytes } = require('./recordings/Recorder');
const recordingViewers = {
  viewerOf: (id) => viewersManager.get(id),
  channels: () => appState.channelManager?.getChannels?.() ?? [],
  isAdmin: (v) => viewersManager.isAdmin(v?.id),
};
app.use('/api/recordings', require('./routes/recordings')(appState, {
  settings: () => require('./routes/settings').recordingSettings(exportSettingsCache.load() || {}),
  ...recordingViewers,
  freeBytes: cachedFreeBytes(config.recordingsDir),
}));
app.use('/api/channels', channelRoutes);
app.use('/api/epg', epgRoutes);
app.use('/api/stream', streamRoutes);
app.use('/api/canvas', require('./routes/canvas')(appState));
app.use('/api/settings', settingsRoutes);
app.use('/api/logos', logosRoutes);
app.use('/api/favorites', favoritesRoutes);
app.use('/api/profiles', profilesRoutes);
app.use('/api/device-presets', devicePresetsRoutes);
app.use('/api/packages', require('./routes/packages')(appState));
app.use('/api/viewers', viewersRoutes);
app.use('/api/export', exportRoutes);
app.use('/api/m3u', m3uRoutes);
app.use('/api/xspf', xspfRoutes);
app.use('/api/xmltv', xmltvRoutes);
app.use('/api/logs', logsRoutes);
app.use('/api/activity', require('./routes/activity')(appState, { viewers: viewersManager, downloads: downloadManager }));
// Solo (SOLO=1) only: the app tells the server its Wi-Fi address, for cast
// links (they point at the cast listener, below), and whether a cast is on;
// and asks what still needs the server (a download, a cast, a recording).
require('./routes/solo').mount(app, config, soloCast, {
  downloadsActive: () => downloadManager.hasActive(),
  castSessions: () => appState.castHls?.size ?? 0,
  recordingsActive: () => (appState.recordings?.active().length ?? 0) > 0,
  nextRecordingAt: () => appState.recordingStore?.nextStart() ?? null,
});
app.use('/stremio', stremioRoutes);
// /proxy must be registered before the SPA static fallback
app.use('/proxy', require('./routes/recordingFile')(appState, recordingViewers));   // a finished recording, for the players
app.use('/proxy', proxyRoutes);
// Xtream Codes API (/player_api.php, /live/…, /movie/…, /series/…) — after
// /api and /proxy so its catch-all /<user>/<pass>/<id> path never shadows them.
app.use(xtreamRoutes);

// ── Serve frontend (built React app) ──────────────────────────────────────
const frontendDist = path.join(__dirname, '..', 'frontend', 'dist');
if (fs.existsSync(frontendDist)) {
  app.use(express.static(frontendDist, {
    setHeaders: (res, filepath) => {
      if (path.basename(filepath) === 'index.html') {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
    }
  }));
  // SPA fallback — serve index.html for all non-API routes.
  // A request for a hashed asset (e.g. a stale chunk after a redeploy) must NOT
  // fall through to index.html: returning 200 + HTML makes the browser try to
  // evaluate HTML as a JS module ("Failed to fetch dynamically imported module").
  // Return a real 404 so it surfaces as a ChunkLoadError and the client can recover.
  // A RegExp path sidesteps path-to-regexp string parsing, since newer
  // versions reject the bare unnamed '*' wildcard.
  app.get(/.*/, (req, res) => {
    if (/\.\w+$/.test(req.path)) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      return res.status(404).type('text/plain').send('Not found');
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(path.join(frontendDist, 'index.html'));
  });
} else {
  // Development: show API info when frontend not built
  app.get('/', (_req, res) => {
    res.json({
      message: 'stalkerweb API is running. Build the frontend with: cd frontend && npm run build',
      endpoints: [
        'GET  /api/health',
        'POST /api/auth/connect',
        'GET  /api/auth/status',
        'DELETE /api/auth/disconnect',
        'GET  /api/channels',
        'GET  /api/channels/groups/all',
        'GET  /api/epg',
        'GET  /api/epg/:channelId',
        'GET  /api/stream/:channelId',
      ],
    });
  });
}

// ── Global error handler ───────────────────────────────────────────────────
app.use((err, _req, res, _next) => {
  log.error('server', `unhandled error: ${err.message}`);
  res.status(500).json({ error: err.message || 'Internal server error' });
});

// ── Start server ───────────────────────────────────────────────────────────
// HOST: 0.0.0.0 (the default) is every address — left to Node, which takes
// IPv6 as well; anything else (Solo: 127.0.0.1) is that address only.
const listenOn = (server, port, cb) =>
  (config.host === '0.0.0.0' ? server.listen(port, cb) : server.listen(port, config.host, cb));
const httpServer = listenOn(app, config.port, () => {
  log.info('server', `stalkerweb running on http://${config.host}:${config.port}`);
  log.info('server', `dataDir: ${config.dataDir}`);
  log.info('server', access.enabled
    ? 'access key set — sign-in required for the web UI, links carry a token'
    : 'no ACCESS_KEY — anyone who can reach this server can use it (fine on a home network; set one before exposing it to the internet)');
  portalSession.autoConnect();
  // The saved movie & series lists, read again daily while connected (and on Refresh now).
  appState.vodRefresher = new (require('./vod/VodRefresher').VodRefresher)({ appState });
  appState.vodRefresher.setSchedule(require('./lib/schedule').scheduleOf(exportSettingsCache.load()).lists);
  appState.vodRefresher.start();
  // VOD Home's New Episodes: a daily, paced check of the shows viewers follow.
  newEpisodes.start();
});
// The port taken (EADDRINUSE) or not allowed: say so, and stop with an error —
// a server that can't listen is no use, and Solo's app picks other ports
// when it starts the server again.
httpServer.on('error', (e) => {
  log.error('server', `can't listen on ${config.host}:${config.port} (${e.code || e.message}) — stopping`);
  process.exit(1);
});

// Solo: the cast stream — and only that — on the Wi-Fi, for a Chromecast, while
// something is cast (lib/soloCast.js). Off without an access key: no share
// token, nothing it could safely answer.
// It takes a free port each time it starts (CAST_PORT is no longer read).
if (config.solo) {
  soloCast.enable({ app, shareToken: access.shareToken, castSessions: () => appState.castHls?.size ?? 0, idleMs: config.castIdleMs });
}

// Optional HTTPS, alongside HTTP. Stremio only installs addons over HTTPS
// (except from 127.0.0.1), so this lets a TV or phone use the Stremio addon
// without a reverse proxy. Set HTTPS_PORT, HTTPS_CERT and HTTPS_KEY (PEM files).
// With only HTTPS_PORT it uses a self-signed certificate: not enough for
// Stremio, but it lets a car's browser play on a canvas (WebCodecs).
// Problems here are logged and HTTP keeps serving — HTTPS is an add-on.
// Renewed certificates (Let's Encrypt, Tailscale: every ~90 days) are picked
// up without a restart: the files are checked every minute and reloaded when
// they change.
let httpsServer = null;
if (config.httpsPort) {
  const readTls = () => require('./lib/tlsCert').loadOrCreateTlsOptions({
    dataDir: config.dataDir, certFile: config.httpsCert, keyFile: config.httpsKey, hosts: config.httpsHosts,
  });
  try {
    httpsServer = require('https').createServer(readTls(), app);
    httpsServer.on('error', (e) => {
      log.error('server', `HTTPS listener on port ${config.httpsPort} failed (${e.code || e.message}) — HTTP is still up on ${config.port}`);
    });
    listenOn(httpsServer, config.httpsPort, () => {
      log.info('server', `stalkerweb also on https://${config.host}:${config.httpsPort}`);
    });
    const reload = (curr, prev) => {
      if (curr.mtimeMs === prev.mtimeMs) return;
      try {
        httpsServer.setSecureContext(readTls());
        log.info('server', 'HTTPS certificate reloaded');
      } catch (e) {
        log.warn('server', `HTTPS certificate changed but could not be reloaded (keeping the old one): ${e.message}`);
      }
    };
    for (const file of new Set([config.httpsCert, config.httpsKey].filter(Boolean))) {
      fs.watchFile(file, { interval: 60_000 }, reload).unref?.();
    }
  } catch (e) {
    httpsServer = null;
    log.error('server', `HTTPS not started — check HTTPS_CERT and HTTPS_KEY: ${e.message}`);
  }
}

// Canvas playback (Tesla Drive): video over a WebSocket, drawn on a canvas.
const canvasWs = require('./lib/canvasWebSocket').attachCanvasWebSocket({
  servers: [httpServer, httpsServer].filter(Boolean),
  app,
  appState,
  access,
});

// ── Graceful shutdown ──────────────────────────────────────────────────────
function shutdown(signal) {
  log.info('server', `${signal} received — shutting down`);
  xtreamIdStore.flush();   // Xtream episode ids handed out in the last second
  watchStore.flush();      // positions from the last few seconds
  skipSegments.flush();    // shows matched in the last second
  appState.castHls?.stopAll();   // channels being cast
  canvasWs.close();   // canvas streams: terminate sockets so their FFmpeg processes stop
  if (appState.sessionManager) {
    log.info('server', 'destroying portal session…');
    appState.sessionManager.destroy();
  }
  httpsServer?.close();
  soloCast.disable();   // the cast listener
  // Recordings first: each one's file finished (renamed from .part) before the server goes.
  Promise.resolve(appState.recordings?.stopAll()).catch(() => {}).finally(() => {
    httpServer.close(() => {
      log.info('server', 'HTTP server closed');
      process.exit(0);
    });
  });
  setTimeout(() => { log.error('server', 'forced exit after timeout'); process.exit(1); }, 5000);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT',  () => shutdown('SIGINT'));

module.exports = app;
