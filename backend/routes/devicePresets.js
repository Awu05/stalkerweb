// routes/devicePresets.js
// Saved device presets: a named set of the custom-device fingerprint fields, kept in
// data/device-presets.json so every browser talking to this server sees the same list.
// GET    /api/device-presets         — { presets: [{ id, name, fields }] }
// POST   /api/device-presets         — { name, fields } saves one (a name already there is replaced)
// DELETE /api/device-presets/:id     — removes one

'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const log = require('../logger');
const { FINGERPRINT_FIELDS } = require('../stalker/identity');

const MAX_PRESETS = 50;
const MAX_NAME = 60;
const MAX_FIELD = 2000;

module.exports = function devicePresetsModule(dataDir) {
  const file = path.join(dataDir, 'device-presets.json');
  const router = express.Router();

  const load = () => {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(raw.presets) ? raw.presets : [];
    } catch {
      return [];
    }
  };
  const save = (presets) => {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ presets }, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  };

  router.get('/', (_req, res) => res.json({ presets: load() }));

  router.post('/', (req, res) => {
    const name = String(req.body?.name ?? '').trim();
    if (!name || name.length > MAX_NAME) {
      return res.status(400).json({ error: `Give the preset a name of up to ${MAX_NAME} characters.` });
    }
    const source = req.body?.fields && typeof req.body.fields === 'object' ? req.body.fields : {};
    const fields = {};
    for (const key of FINGERPRINT_FIELDS) {
      const value = String(source[key] ?? '').trim();
      if (value.length > MAX_FIELD) return res.status(400).json({ error: `${key} is too long.` });
      fields[key] = value;
    }
    const presets = load();
    const same = presets.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (!same && presets.length >= MAX_PRESETS) {
      return res.status(400).json({ error: `Up to ${MAX_PRESETS} presets can be saved.` });
    }
    const preset = { id: same?.id ?? `dev_${crypto.randomBytes(6).toString('hex')}`, name, fields };
    try {
      save(same ? presets.map((p) => (p.id === same.id ? preset : p)) : [...presets, preset]);
    } catch (e) {
      log.error('device-presets', `couldn't save: ${e.message}`);
      return res.status(500).json({ error: 'Could not save the preset.' });
    }
    return res.json({ preset, presets: load() });
  });

  router.delete('/:id', (req, res) => {
    const presets = load();
    if (!presets.some((p) => p.id === req.params.id)) return res.status(404).json({ error: 'No such preset.' });
    try {
      save(presets.filter((p) => p.id !== req.params.id));
    } catch (e) {
      log.error('device-presets', `couldn't delete: ${e.message}`);
      return res.status(500).json({ error: 'Could not delete the preset.' });
    }
    return res.json({ presets: load() });
  });

  return router;
};
