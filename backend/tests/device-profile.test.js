import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { describeDevice, DEVICE_PROFILE } = require('../stalker/deviceProfile');

describe('describeDevice', () => {
  it('keeps the MAG250 defaults when a connection sets nothing', () => {
    expect(describeDevice({ stb_type: '', x_user_agent: '  ' })).toEqual(DEVICE_PROFILE);
    expect(describeDevice(null)).toEqual(DEVICE_PROFILE);
    expect(describeDevice({ stb_ver: 123 })).toEqual(DEVICE_PROFILE);
    expect(describeDevice({ stb_ver: '  ' })).toEqual(DEVICE_PROFILE);
  });

  it("shows a connection's own fingerprint", () => {
    const d = describeDevice({
      stb_type: 'π+', hw_version: '1.00.00', x_user_agent: 'Model: PI+; Link: Ethernet',
      stb_ver: 'ImageDescription: 1.00.51; ImageDate: x; PORTAL version: 5.6.2',
    });
    expect(d.stb_type).toBe('π+');
    expect(d.hw_version).toBe('1.00.00');
    expect(d.x_user_agent).toBe('Model: PI+; Link: Ethernet');
    expect(d.image_description).toBe('1.00.51');
    expect(d.portal_version).toBe('5.6.2');
    expect(d.user_agent).toBe(DEVICE_PROFILE.user_agent);
  });
});
