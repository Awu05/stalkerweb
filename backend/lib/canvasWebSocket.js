// lib/canvasWebSocket.js
// WebSocket transport for the canvas player: /api/canvas/stream?type=…&…
//
// Each connection spawns one FFmpeg process producing MPEG1 video + MP2 audio
// in MPEG-TS, the pair JSMpeg decodes on a canvas/WebAudio without a <video>
// or <audio> element. Tesla's Drive-mode browser pauses those elements at the
// vehicle level; this path has neither, so a passenger can keep watching.
//
// Traffic is one-way (server → browser). The browser stops the stream by
// closing the socket, which kills its FFmpeg process.

'use strict';

const { spawn } = require('child_process');
const { WebSocketServer, WebSocket } = require('ws');
const FfmpegService = require('../stalker/FfmpegService');
const { resolveCanvasTarget } = require('../routes/canvas');
const log = require('../logger');
const TAG = 'canvas';

const PATH = '/api/canvas/stream';
const MAX_CLIENTS = 4;
const HEARTBEAT_MS = 60_000;
const HIGH_WATER = 4 * 1024 * 1024;
const LOW_WATER = 1024 * 1024;

function authorize(req, access) {
  if (!access?.enabled) return true;
  try {
    // IncomingMessage has no Express req.get(); grantOf reads the cookie and
    // bearer header from headers, with get() for the latter.
    const httpReq = { headers: req.headers, get: (name) => req.headers[String(name).toLowerCase()] };
    return access.grantOf(httpReq) === 'full';
  } catch { return false; }
}

async function ensurePortal(appState) {
  if (appState.sessionManager?.isAuthenticated?.()) return true;
  if (appState.ensureSession) {
    await appState.ensureSession();
    return !!appState.sessionManager?.isAuthenticated?.();
  }
  return false;
}

function attachCanvasWebSocket({ servers, appState, access }) {
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
  let active = 0;

  wss.on('connection', async (ws, req) => {
    let closed = false;
    let ffmpeg = null;
    let heartbeat = null;
    let paused = false;
    let resumeTimer = null;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (resumeTimer) { clearInterval(resumeTimer); resumeTimer = null; }
      if (heartbeat) { clearInterval(heartbeat); heartbeat = null; }
      if (ffmpeg) {
        try { ffmpeg.kill('SIGKILL'); } catch { /* already gone */ }
        ffmpeg = null;
        active = Math.max(0, active - 1);
      }
    };
    ws.on('close', cleanup);
    ws.on('error', cleanup);

    try {
      if (!authorize(req, access)) return ws.close(1008, 'Access key required');
      if (active >= MAX_CLIENTS) return ws.close(1013, 'Too many canvas streams');
      if (!FfmpegService.isAvailable()) return ws.close(1011, 'FFmpeg is not installed');
      if (!(await ensurePortal(appState))) return ws.close(1011, 'Not connected to a portal');

      const u = new URL(req.url, 'http://localhost');
      const params = Object.fromEntries(u.searchParams.entries());
      const startSec = Math.max(0, Number(params.start) || 0);
      const target = await resolveCanvasTarget(appState, params);
      if (closed || ws.readyState !== WebSocket.OPEN) return;

      const args = FfmpegService.canvasArgs(target.url, target.headers, target.live ? 0 : startSec);
      log.info(TAG, `start ${params.type || '?'} ${target.title ? `"${target.title}"` : params.id || params.videoId || ''}${startSec ? ` @${Math.round(startSec)}s` : ''}`);
      ffmpeg = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
      active++;
      if (target.live && target.channelId) appState.channelManager?.recordStreamSuccess?.(target.channelId);

      let stderrTail = '';
      ffmpeg.stderr.on('data', (chunk) => {
        stderrTail = (stderrTail + chunk.toString()).slice(-2000);
      });

      const maybeResume = () => {
        if (!paused || !ffmpeg) return;
        if (ws.bufferedAmount <= LOW_WATER) {
          paused = false;
          ffmpeg.stdout.resume();
          if (resumeTimer) { clearInterval(resumeTimer); resumeTimer = null; }
        }
      };

      ffmpeg.stdout.on('data', (chunk) => {
        if (closed || ws.readyState !== WebSocket.OPEN) return;
        try { ws.send(chunk); } catch { cleanup(); return; }
        if (!paused && ws.bufferedAmount > HIGH_WATER) {
          paused = true;
          ffmpeg.stdout.pause();
          resumeTimer = setInterval(maybeResume, 100);
        }
      });

      ffmpeg.on('error', (err) => {
        log.warn(TAG, `FFmpeg error: ${err.message}`);
        try { ws.close(1011, 'Player unavailable'); } catch { /* already gone */ }
        cleanup();
      });

      ffmpeg.on('close', (code, signal) => {
        const failed = !closed && code !== 0;
        if (failed) {
          const why = stderrTail.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop() || '';
          log.warn(TAG, `FFmpeg exited code=${code} signal=${signal}${why ? ` — ${why}` : ''}`);
          if (target.live && target.channelId) appState.channelManager?.recordStreamError?.(target.channelId);
        }
        try {
          if (ws.readyState === WebSocket.OPEN) ws.close(failed ? 1011 : 1000, failed ? 'Stream stopped' : 'Stream ended');
        } catch { /* already gone */ }
        cleanup();
      });

      appState.touchActivity?.();
      heartbeat = setInterval(() => appState.touchActivity?.(), HEARTBEAT_MS);
    } catch (e) {
      log.warn(TAG, `could not start stream: ${e.message}`);
      try { ws.close(1011, 'Could not start the stream'); } catch { /* already gone */ }
      cleanup();
    }
  });

  const onUpgrade = (req, socket, head) => {
    const u = new URL(req.url, 'http://localhost');
    if (u.pathname !== PATH) return;
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  };

  for (const server of servers.filter(Boolean)) server.on('upgrade', onUpgrade);

  return {
    close: () => {
      for (const ws of wss.clients) { try { ws.terminate(); } catch { /* already gone */ } }
      try { wss.close(); } catch { /* already closed */ }
    },
  };
}

module.exports = { attachCanvasWebSocket, authorize };
