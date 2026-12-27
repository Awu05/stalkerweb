// lib/canvasWebSocket.js
// WebSocket transport for the canvas player: /api/canvas/stream?type=…&…
//
// Each connection runs one FFmpeg process whose output the browser decodes
// itself and draws on a canvas, with WebAudio sound: fragmented MP4 for
// WebCodecs with format=mp4, else MPEG-TS for JSMpeg (FfmpegService.canvasArgs).
// Tesla's Drive-mode browser pauses <video> and <audio> elements at the vehicle
// level; this path has neither, so a passenger can keep watching.
//
// The browser sends 'pause' when it has buffered enough and 'resume' when it
// wants more. It stops the stream by closing the socket, which kills its FFmpeg
// process.

'use strict';

const http = require('http');
const { spawn } = require('child_process');
const { WebSocketServer, WebSocket } = require('ws');
const FfmpegService = require('../stalker/FfmpegService');
const { resolveCanvasTarget } = require('../routes/canvas');
const log = require('../logger');
const TAG = 'canvas';

const PATH = '/api/canvas/stream';
const MAX_CLIENTS = 4;
const PING_MS = 20_000;
const HIGH_WATER = 4 * 1024 * 1024;
const LOW_WATER = 1024 * 1024;

const authorize = (req, access) => !access?.enabled || access.grantOf(req) === 'full';

async function ensurePortal(appState) {
  if (appState.sessionManager?.isAuthenticated?.()) return true;
  if (appState.ensureSession) {
    await appState.ensureSession();
    return !!appState.sessionManager?.isAuthenticated?.();
  }
  return false;
}

/**
 * Answers an upgrade request that isn't ours as plain HTTP. With an 'upgrade'
 * listener Node hands over every request that offers one (curl --http2 sends
 * `Upgrade: h2c`), and would otherwise leave it unanswered.
 */
function serveAsHttp(server, req, socket) {
  const res = new http.ServerResponse(req);
  res.shouldKeepAlive = false;
  res.assignSocket(socket);
  socket.on('error', () => socket.destroy());
  res.on('finish', () => socket.end());
  server.emit('request', req, res);
}

/** Closes sockets whose browser is gone without saying so (a car out of coverage). */
function watchLiveness(ws, pingMs) {
  let alive = true;
  ws.on('pong', () => { alive = true; });
  const timer = setInterval(() => {
    if (!alive) return ws.terminate();
    alive = false;
    ws.ping();
  }, pingMs);
  ws.once('close', () => clearInterval(timer));
  // On a slow link the ping waits behind buffered video: data leaving counts too.
  return () => { alive = true; };
}

/**
 * `app` is the Express app: its request prototype gives an upgrade request the
 * get() and ip (behind a trusted proxy) that the access check reads.
 */
function attachCanvasWebSocket({ servers, app, appState, access, pingMs = PING_MS, spawnProcess = spawn }) {
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
  let active = 0;

  wss.on('connection', async (ws, req) => {
    let closed = false;
    let holdsSlot = false;
    let ffmpeg = null;
    let explainSilence = null;
    const leaving = new AbortController();
    let drainTimer = null;
    let browserFull = false;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      leaving.abort();
      explainSilence?.();
      clearInterval(drainTimer);
      ffmpeg?.kill('SIGKILL');
      if (holdsSlot) active--;
    };
    ws.on('close', cleanup);
    ws.on('error', cleanup);
    const markAlive = watchLiveness(ws, pingMs);

    // FFmpeg waits while the browser has enough, or the network is behind.
    const flow = () => {
      if (closed || !ffmpeg) return;
      if (ws.bufferedAmount > HIGH_WATER && !drainTimer) {
        drainTimer = setInterval(() => {
          if (ws.bufferedAmount > LOW_WATER) return;
          clearInterval(drainTimer);
          drainTimer = null;
          flow();
        }, 100);
      }
      const wait = browserFull || !!drainTimer;
      if (wait !== ffmpeg.stdout.isPaused()) ffmpeg.stdout[wait ? 'pause' : 'resume']();
    };
    ws.on('message', (data) => {
      const said = data.toString();
      if (said !== 'pause' && said !== 'resume') return;
      browserFull = said === 'pause';
      flow();
    });

    const run = (target, { url, headers, proxied = false }, fallback, startSec, format) => {
      const proc = spawnProcess('ffmpeg', FfmpegService.canvasArgs(url, headers, startSec, format, { oneRequest: proxied }), { stdio: ['ignore', 'pipe', 'pipe'] });
      ffmpeg = proc;
      let stderrTail = '';
      let sentAny = false;
      const startedAt = Date.now();
      const seconds = () => ((Date.now() - startedAt) / 1000).toFixed(1);
      const lastError = () => stderrTail.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop();
      explainSilence = () => {
        if (!sentAny) log.warn(TAG, `"${target.title}" stopped after ${seconds()}s without any video — FFmpeg: ${lastError() || 'no message, still waiting for the source'}`);
      };

      proc.stderr.on('data', (chunk) => {
        stderrTail = (stderrTail + chunk.toString()).slice(-2000);
      });

      proc.stdout.on('data', (chunk) => {
        if (closed || ws.readyState !== WebSocket.OPEN) return;
        if (!sentAny) {
          sentAny = true;
          if (target.live) appState.channelManager?.recordStreamSuccess?.(target.channelId);
          log.info(TAG, `"${target.title}" first video after ${seconds()}s`);
        }
        ws.send(chunk, (err) => { if (!err) markAlive(); });
        flow();
      });

      proc.on('error', (err) => {
        explainSilence = null;
        log.warn(TAG, `FFmpeg error: ${err.message}`);
        ws.close(1011, 'Player unavailable');
        cleanup();
      });

      proc.on('close', (code, signal) => {
        if (closed) return;
        explainSilence = null;
        const failed = code !== 0 || !sentAny;
        if (failed) {
          log.warn(TAG, `FFmpeg exited code=${code} signal=${signal}${lastError() ? ` — ${lastError()}` : ''}`);
          if (!sentAny && fallback && ws.readyState === WebSocket.OPEN) {
            log.info(TAG, `retrying "${target.title}" with the channel's own link`);
            run(target, fallback, null, startSec, format);
            return;
          }
          if (target.live) appState.channelManager?.recordStreamError?.(target.channelId);
        }
        ws.close(failed ? 1011 : 1000, failed ? 'Stream stopped' : 'Stream ended');
        cleanup();
      });
    };

    try {
      if (!authorize(req, access)) return ws.close(1008, 'Access key required');
      if (active >= MAX_CLIENTS) return ws.close(1013, 'Too many canvas streams');
      active++;
      holdsSlot = true;
      if (!FfmpegService.isAvailable()) return ws.close(1011, 'FFmpeg is not installed');
      if (!(await ensurePortal(appState))) return ws.close(1011, 'Not connected to a portal');

      const params = Object.fromEntries(new URL(req.url, 'http://localhost').searchParams);
      const target = await resolveCanvasTarget(appState, params, { signal: leaving.signal });
      if (closed || ws.readyState !== WebSocket.OPEN) return;

      const startSec = target.live ? 0 : Math.max(0, Number(params.start) || 0);
      log.info(TAG, `start ${params.type} "${target.title || target.activityId}"${startSec ? ` @${Math.round(startSec)}s` : ''} (${params.format === 'mp4' ? 'H.264' : 'basic'})`);
      run(target, target, target.fallback, startSec, params.format);

      // A live channel's requests to the proxy count as the open stream already.
      if (!(target.live && target.proxied)) appState.attachStreamHeartbeat?.(req, ws);
      const playing = {
        ip: req.ip, ua: req.get('user-agent') || '', kind: target.live ? 'live' : 'vod', id: target.activityId,
        viewerId: appState.viewers?.get(params.viewer)?.id ?? null,
      };
      appState.activity?.claim({ ...playing, title: target.title });
      if (appState.activity) ws.once('close', appState.activity.touch(playing));
    } catch (e) {
      if (closed) return;
      log.warn(TAG, `could not start stream: ${e.message}`);
      ws.close(1011, 'Could not start the stream');
      cleanup();
    }
  });

  for (const server of servers) {
    server.on('upgrade', (req, socket, head) => {
      if (req.url.split('?')[0] !== PATH) return serveAsHttp(server, req, socket);
      Object.setPrototypeOf(req, app.request);
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    });
  }

  return {
    close: () => {
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}

module.exports = { attachCanvasWebSocket };
