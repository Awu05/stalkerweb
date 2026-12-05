'use strict';

const { randomUUID } = require('node:crypto');
const express = require('express');
const sessionMiddleware = require('../middleware/session');
const { allPackages, packageId } = require('../stalker/portalDump');
const log = require('../logger');

const TAG = 'packages';
const LIST = { type: 'account_info', action: 'get_user_packages' };
const QUOTE_TTL_MS = 10 * 60_000;

function plain(row) {
  return {
    id: packageId(row),
    name: typeof row.name === 'string' ? row.name : '',
    type: typeof row.type === 'string' ? row.type : '',
    optional: row.optional === true || row.optional === 1 || row.optional === '1',
    subscribed: row.subscribed === true || row.subscribed === 1 || row.subscribed === '1',
  };
}

async function readPackages(client) {
  const body = await client._stalkerCall(LIST, false, {});
  const all = await allPackages(client, LIST, body?.js ?? body, { timeout: client.timeout, strict: true });
  if (!Array.isArray(all?.data)) throw new Error('The portal did not return a package list.');
  return all.data.filter(packageId).map(plain);
}

const find = (packages, id) => packages.find((pkg) => pkg.id === id);

function staleQuote(res) {
  return res.status(409).json({ error: 'The connection or package state changed. Review the current package and request a new price.', staleQuote: true });
}

module.exports = function packagesRoutes(appState) {
  const router = express.Router();
  const sessions = new WeakMap();
  const confirmed = new Map();
  const changing = new Set();
  router.use(sessionMiddleware(appState));
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  function snapshot() {
    const session = appState.sessionManager;
    let state = sessions.get(session);
    if (!state) {
      state = { scope: randomUUID(), quotes: new Map() };
      sessions.set(session, state);
    }
    const portal = session.client.getBasePath?.();
    const { mac, login } = session.identity ?? {};
    const account = portal && mac ? [portal, String(mac).toUpperCase(), login ?? ''] : [state.scope];
    return { session, state, account, channelManager: appState.channelManager };
  }

  const current = ({ session }) => appState.sessionManager === session && session.isAuthenticated();
  const packageKey = (context, id) => JSON.stringify([...context.account, id]);

  function reconcile(context, packages) {
    return packages.map((pkg) => {
      const key = packageKey(context, pkg.id);
      if (!confirmed.has(key)) return pkg;
      const subscribed = confirmed.get(key);
      if (subscribed !== pkg.subscribed) return { ...pkg, subscribed };
      if (!changing.has(key)) confirmed.delete(key);
      return pkg;
    });
  }

  router.get('/', async (_req, res) => {
    const context = snapshot();
    try {
      const packages = await readPackages(context.session.client);
      if (!current(context)) return staleQuote(res);
      res.json({ packages: reconcile(context, packages), scope: context.state.scope });
    } catch (e) {
      log.error(TAG, `list failed: ${e.message}`);
      res.status(502).json({ error: "Couldn't read the package list from the portal." });
    }
  });

  router.get('/:id/price', async (req, res) => {
    const context = snapshot();
    if (req.query.scope !== context.state.scope) return staleQuote(res);
    const { id } = req.params;
    const key = packageKey(context, id);
    const client = context.session.client;
    try {
      const packages = reconcile(context, await readPackages(client));
      if (!current(context) || changing.has(key) || confirmed.has(key)) return staleQuote(res);
      const pkg = find(packages, id);
      if (!pkg) return res.status(404).json({ error: 'No such package.' });
      if (!pkg.optional) return res.status(403).json({ error: 'This package is part of the plan and cannot be changed.' });

      const body = await client._stalkerCall({ type: 'account', action: 'check_price', package_id: id }, false, {});
      if (!current(context) || changing.has(key) || confirmed.has(key)) return staleQuote(res);
      const js = body?.js ?? body;
      const price = typeof js?.result === 'string' ? js.result.trim() : js?.result;
      const message = typeof js?.message === 'string' ? js.message : undefined;
      if (!(typeof price === 'number' || (typeof price === 'string' && price !== ''))
        || !Number.isFinite(Number(price)) || Number(price) < 0) {
        return res.status(502).json({ error: message || 'The portal did not give a valid price.' });
      }
      const quote = randomUUID();
      context.state.quotes.set(id, { quote, subscribe: !pkg.subscribed, expires: Date.now() + QUOTE_TTL_MS });
      res.json({ id, price, message, quote, subscribe: !pkg.subscribed });
    } catch (e) {
      log.warn(TAG, `package price failed: ${e.message}`);
      res.status(502).json({ error: "Couldn't get a price quote from the portal." });
    }
  });

  router.post('/:id', async (req, res) => {
    const { subscribe, confirm, quote } = req.body ?? {};
    if (confirm !== true || typeof subscribe !== 'boolean' || typeof quote !== 'string' || !quote) {
      return res.status(400).json({ error: 'Confirm a package change using a current price quote.' });
    }

    const context = snapshot();
    const { id } = req.params;
    const { quotes } = context.state;
    const offered = quotes.get(id);
    const key = packageKey(context, id);
    if (offered?.quote !== quote || offered.subscribe !== subscribe || offered.expires <= Date.now() || changing.has(key)) {
      return staleQuote(res);
    }
    quotes.delete(id);
    changing.add(key);
    const client = context.session.client;
    const action = subscribe ? 'subscribe_to_package' : 'unsubscribe_from_package';

    try {
      const before = reconcile(context, await readPackages(client));
      if (res.destroyed) return;
      if (!current(context) || confirmed.has(key)) return staleQuote(res);
      const pkg = find(before, id);
      if (!pkg || !pkg.optional || pkg.subscribed === subscribe) return staleQuote(res);

      let reply;
      try {
        const body = await client._stalkerCall({ type: 'account', action, package_id: id }, false, {});
        reply = body?.js ?? body;
      } catch (e) {
        log.warn(TAG, `change result unknown for package ${id}: ${e.message}`);
        return res.status(502).json({ error: 'The portal did not report whether the subscription changed. Check the package before trying again.' });
      }
      const message = typeof reply?.message === 'string' ? reply.message : '';
      if (message || !(reply?.result === true || Number(reply?.result) > 0)) {
        return res.status(409).json({ error: message || 'The portal did not confirm the change.' });
      }

      confirmed.set(key, subscribe);
      log.info(TAG, `${subscribe ? 'subscribed to' : 'left'} package ${id} (${pkg.name})`);
      Promise.resolve().then(() => {
        if (current(context)) return context.channelManager?.refreshChannels?.();
      }).catch((e) => log.warn(TAG, `channel reload failed: ${e.message}`));
      res.json({ packages: reconcile(context, before), changed: true });
    } catch (e) {
      log.error(TAG, `change failed: ${e.message}`);
      res.status(502).json({ error: "Couldn't check the current subscription." });
    } finally {
      changing.delete(key);
    }
  });

  return router;
};
