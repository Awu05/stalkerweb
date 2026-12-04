'use strict';

// /api/packages — the portal's Service management (what the STB shows under
// Account > Service management): the packages on the tariff plan, with which are
// subscribed; the price of one; subscribing to or leaving an optional one.
// Subscribing can cost money, so POST changes nothing unless the body says
// { confirm: true }, and only optional packages can be changed.

const express = require('express');
const sessionMiddleware = require('../middleware/session');
const { allPackages } = require('../stalker/portalDump');
const log = require('../logger');

const TAG = 'packages';
const LIST = { type: 'account_info', action: 'get_user_packages' };

function plain(row) {
  return {
    id: String(row.package_id ?? row.services_package_id ?? ''),
    name: typeof row.name === 'string' ? row.name : '',
    type: typeof row.type === 'string' ? row.type : '',
    optional: row.optional === true || row.optional === 1 || row.optional === '1',
    subscribed: row.subscribed === true || row.subscribed === 1 || row.subscribed === '1',
  };
}

// How the box reads the portal's reply (service_management.js): a falsy reply or
// { result: 0 } is a server error, { message } is the portal explaining a refusal,
// and success is result > 0 for subscribing, result === true for leaving.
function outcomeOf(reply, subscribe) {
  if (!reply) return { ok: false, message: 'The portal gave no answer.' };
  if (typeof reply.message === 'string' && reply.message) return { ok: false, message: reply.message };
  if (reply.result === 0 || reply.result === '0' || reply.result === false) return { ok: false, message: 'The portal refused the change.' };
  const ok = subscribe ? Number(reply.result) > 0 || reply.result === true : reply.result === true || Number(reply.result) > 0;
  return ok ? { ok: true } : { ok: false, message: 'The portal did not confirm the change.' };
}

module.exports = function packagesRoutes(appState, { settleMs = 800 } = {}) {
  const router = express.Router();
  router.use(sessionMiddleware(appState));

  async function readPackages() {
    const client = appState.sessionManager.client;
    const body = await client._stalkerCall(LIST, false, {});
    const first = body?.js ?? body;
    const all = await allPackages(client, LIST, first, { timeout: client.timeout });
    const rows = Array.isArray(all?.data) ? all.data : [];
    return rows.filter((row) => row && (row.package_id ?? row.services_package_id) != null).map(plain);
  }

  const find = (packages, id) => packages.find((p) => p.id === String(id));

  // GET /api/packages
  router.get('/', async (_req, res) => {
    try {
      res.json({ packages: await readPackages() });
    } catch (e) {
      log.error(TAG, `list failed: ${e.message}`);
      res.status(502).json({ error: "Couldn't read the package list from the portal." });
    }
  });

  // GET /api/packages/:id/price — what the portal says it costs (or why it can't say)
  router.get('/:id/price', async (req, res) => {
    try {
      const pkg = find(await readPackages(), req.params.id);
      if (!pkg) return res.status(404).json({ error: 'No such package.' });
      const body = await appState.sessionManager.client._stalkerCall(
        { type: 'account', action: 'check_price', package_id: pkg.id }, false, {});
      const js = body?.js ?? body;
      // { result: '0' } is free, { result: <amount> } the price, { message } a refusal.
      const message = typeof js?.message === 'string' ? js.message : undefined;
      const result = js && typeof js === 'object' ? js.result : undefined;
      res.json({ id: pkg.id, price: result === false || result === undefined ? null : result, ...(message ? { message } : {}) });
    } catch (e) {
      log.warn(TAG, `price check failed: ${e.message}`);
      res.json({ id: String(req.params.id), price: null });
    }
  });

  // POST /api/packages/:id  { subscribe: boolean, confirm: true }
  router.post('/:id', async (req, res) => {
    const { subscribe, confirm } = req.body || {};
    if (confirm !== true || typeof subscribe !== 'boolean') {
      return res.status(400).json({ error: 'Send { subscribe: true|false, confirm: true }.' });
    }
    try {
      const before = await readPackages();
      const pkg = find(before, req.params.id);
      if (!pkg) return res.status(404).json({ error: 'No such package.' });
      if (!pkg.optional) return res.status(403).json({ error: 'This package is part of the plan and cannot be changed.' });
      if (pkg.subscribed === subscribe) return res.json({ packages: before, changed: false });

      const action = subscribe ? 'subscribe_to_package' : 'unsubscribe_from_package';
      const body = await appState.sessionManager.client._stalkerCall({ type: 'account', action, package_id: pkg.id }, false, {});
      const js = body?.js ?? body;
      const outcome = outcomeOf(js, subscribe);
      if (!outcome.ok) {
        log.warn(TAG, `portal refused ${action} ${pkg.id}: ${JSON.stringify(js)?.slice(0, 200)}`);
        return res.status(409).json({ error: outcome.message });
      }
      log.info(TAG, `${subscribe ? 'subscribed to' : 'left'} package ${pkg.id} (${pkg.name})`);
      // The portal's list can lag a moment behind a change it has just confirmed:
      // read again until it agrees, and if it still doesn't, go by the confirmation.
      let after = await readPackages();
      for (let tries = 0; tries < 3 && find(after, pkg.id)?.subscribed !== subscribe; tries++) {
        await new Promise((resolve) => setTimeout(resolve, settleMs));
        after = await readPackages();
      }
      const settled = find(after, pkg.id)?.subscribed === subscribe;
      if (!settled) after = after.map((p) => (p.id === pkg.id ? { ...p, subscribed: subscribe } : p));
      // The catalogue depends on the subscription: reload it in the background.
      appState.channelManager?.refreshChannels?.().catch((e) => log.warn(TAG, `channel reload failed: ${e.message}`));
      res.json({ packages: after, changed: true, settled });
    } catch (e) {
      log.error(TAG, `change failed: ${e.message}`);
      res.status(502).json({ error: "Couldn't change the subscription." });
    }
  });

  return router;
};
