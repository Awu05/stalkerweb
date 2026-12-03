'use strict';

const { STB_VERSION_STRING } = require('./identity');

function parseVersionString(ver) {
  const get = (key) => {
    const m = ver.match(new RegExp(key + ':\\s*([^;]+)'));
    return m ? m[1].trim() : null;
  };
  return {
    image_description:     get('ImageDescription'),
    image_date:            get('ImageDate'),
    portal_version:        get('PORTAL version'),
    js_api_version:        get('JS API version'),
    stb_api_version:       get('STB API version'),
    player_engine_version: get('Player Engine version'),
  };
}

const DEVICE_PROFILE = {
  stb_type:     'MAG250',
  hw_version:   '1.7-BD-00',
  image_version: '216',
  user_agent:   'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stb mergotv/4.2.16.40 Safari/533.3',
  x_user_agent: 'Model: MAG250; Link: WiFi',
  ...parseVersionString(STB_VERSION_STRING),
};

// The device a connection actually presents: DEVICE_PROFILE with that
// connection's fingerprint overrides (identity.js FINGERPRINT_FIELDS) applied —
// what the Setup page's Device Profile card shows. `source` is an identity or a
// saved connection; blank fields keep the MAG250 defaults.
function describeDevice(source) {
  if (!source) return DEVICE_PROFILE;
  const pick = (v, fallback) => (typeof v === 'string' && v.trim()) || fallback;
  return {
    ...DEVICE_PROFILE,
    ...(source.stb_ver ? parseVersionString(source.stb_ver) : {}),
    stb_type:      pick(source.stb_type, DEVICE_PROFILE.stb_type),
    hw_version:    pick(source.hw_version, DEVICE_PROFILE.hw_version),
    image_version: pick(source.image_version, DEVICE_PROFILE.image_version),
    user_agent:    pick(source.user_agent, DEVICE_PROFILE.user_agent),
    x_user_agent:  pick(source.x_user_agent, DEVICE_PROFILE.x_user_agent),
  };
}

module.exports = { DEVICE_PROFILE, describeDevice };
