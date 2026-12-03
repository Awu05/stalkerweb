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

// Apply the connection's fingerprint overrides to the display defaults.
function describeDevice(source) {
  if (!source) return DEVICE_PROFILE;
  // A custom device shows what it sends, a blank one blank; any other, the MAG250 default.
  const custom = source.custom_device === true;
  const pick = (v, fallback) => (typeof v === 'string' && v.trim()) || (custom ? '' : fallback);
  const version = pick(source.stb_ver, '');
  return {
    ...DEVICE_PROFILE,
    ...(custom || version ? parseVersionString(version) : {}),
    stb_type:      pick(source.stb_type, DEVICE_PROFILE.stb_type),
    hw_version:    pick(source.hw_version, DEVICE_PROFILE.hw_version),
    image_version: pick(source.image_version, DEVICE_PROFILE.image_version),
    user_agent:    pick(source.user_agent, DEVICE_PROFILE.user_agent),
    x_user_agent:  pick(source.x_user_agent, DEVICE_PROFILE.x_user_agent),
  };
}

module.exports = { DEVICE_PROFILE, describeDevice };
