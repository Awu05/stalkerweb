// routes/canvas.js
// GET /api/canvas/info — the duration/codecs of a VOD title for canvas playback.
//
// The stream itself is served over a WebSocket by lib/canvasWebSocket.js; this
// router only answers the HTTP metadata lookup the canvas player needs before
// it starts (a VOD title's seek bar needs its duration).

'use strict';

const express = require('express');
const sessionMiddleware = require('../middleware/session');
const FfmpegService = require('../stalker/FfmpegService');
const log = require('../logger');
const TAG = 'canvas';

/**
 * Resolve what a canvas WebSocket or info request should play, from query
 * parameters shaped like the player URLs: type=live&id=… or type=vod&videoId=…
 * Returns { url, headers, live, title }. Throws { status, message } on error.
 */
async function resolveCanvasTarget(appState, params) {
  const type = String(params.type || '');
  if (type === 'live') {
    const rawId = String(params.id ?? '');
    if (!/^\d+$/.test(rawId)) throw Object.assign(new Error('Invalid channel ID'), { status: 400 });
    const channel = await appState.channelManager?.waitForChannel(rawId);
    if (!channel) throw Object.assign(new Error('Channel not found'), { status: 404 });
    let resolved;
    try {
      resolved = await appState.channelManager.resolveStream(channel);
    } catch (e) {
      throw Object.assign(new Error(`Stream resolution failed: ${e.message}`), { status: 502 });
    }
    const url = resolved?.url;
    if (!url) throw Object.assign(new Error('Could not resolve stream URL'), { status: 502 });
    let headers = {};
    try { headers = appState.channelManager.client?.streamHeadersFor?.(url) || {}; } catch { /* use none */ }
    appState.touchActivity?.();
    return { url, headers, live: true, title: channel.name || '', channelId: rawId };
  }

  if (type === 'vod') {
    const videoId = String(params.videoId || '');
    if (!videoId) throw Object.assign(new Error('videoId is required'), { status: 400 });
    const series = parseInt(params.series || '0', 10) || 0;
    let url;
    try {
      url = await appState.vodManager.getStreamUrl(videoId, params.cmd || null, series, {
        seasonId: params.seasonId || '', episodeId: params.episodeId || '',
      });
    } catch (e) {
      throw Object.assign(new Error(e.message || 'Stream resolution failed'), { status: 502 });
    }
    if (!url) throw Object.assign(new Error('Could not resolve stream URL'), { status: 502 });
    let headers = {};
    try { headers = appState.vodManager.client?.streamHeadersFor?.(url) || {}; } catch { /* use none */ }
    appState.touchActivity?.();
    return { url, headers, live: false, title: String(params.title || '') };
  }

  throw Object.assign(new Error('Unknown canvas stream type'), { status: 400 });
}

module.exports = function canvasRoutes(appState) {
  const router = express.Router();
  const requireSession = sessionMiddleware(appState);

  router.get('/info', requireSession, async (req, res) => {
    try {
      const target = await resolveCanvasTarget(appState, req.query);
      const probe = await FfmpegService.probeCodecs(target.url, target.headers);
      res.json({
        duration: probe?.duration || null,
        video: probe?.video || null,
        audio: probe?.audio || null,
        title: target.title,
      });
    } catch (e) {
      const status = e.status || 502;
      if (status >= 500) log.warn(TAG, `info failed: ${e.message}`);
      res.status(status).json({ error: e.message || 'Could not read the stream' });
    }
  });

  return router;
};

module.exports.resolveCanvasTarget = resolveCanvasTarget;
