'use strict';

/**
 * Whether a URL's hostname is a private, loopback or link-local address
 * (including the 169.254.169.254 cloud metadata address), which the server
 * must not fetch on a caller's behalf. Takes URL.hostname, so an IPv6 address
 * comes in brackets.
 */
function isPrivateOrLoopbackHost(hostname) {
  const h = (hostname || '').toLowerCase().replace(/\.$/, '');
  if (!h || h === 'localhost' || h.endsWith('.localhost')) return true;
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const a = parseInt(m[1], 10), b = parseInt(m[2], 10);
    return a === 127 || a === 10 || a === 0
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 169 && b === 254);
  }
  if (!h.startsWith('[')) return false;
  // Unspecified, loopback, IPv4-mapped, link-local (fe80::/10), unique-local (fc00::/7).
  return /^\[(::1?\]|::ffff:|fe[89ab]|f[cd])/.test(h);
}

module.exports = { isPrivateOrLoopbackHost };
