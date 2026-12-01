#!/usr/bin/env bash
# Packs the StalkerWeb server for the Solo app: backend/'s tracked files,
# without its tests and dev tools, with its production dependencies (all plain JavaScript), zipped to
# app/src/solo/assets/server.zip. Next to it, server.version names this exact
# server — a hash of what's in the zip — so the app unpacks it again only when
# it changed (ServerInstaller). Both are build outputs (gitignored). Run before
# Gradle builds a Solo variant.
set -euo pipefail

repo="$(cd "$(dirname "$0")/../.." && pwd)"
assets="$repo/android/app/src/solo/assets"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Only the files git tracks (as they are in the working tree): never a stray
# .env, local data or anything else lying about in backend/.
git -C "$repo" ls-files -z -- backend \
  | grep -zv -e '^backend/node_modules/' -e '^backend/tests/' \
      -e '^backend/eslint\.config\.js$' -e '^backend/vitest\.config\.js$' \
  | tar -C "$repo" --null -T - -cf - | tar -C "$work" -xf -

# The lockfile's versions exactly, nothing for development, and no install
# scripts (there are no native addons to build).
(cd "$work/backend" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error)

# Solo's Node (nodejs-mobile) is built without ICU: a regex with a Unicode
# property escape (\p{…}) is a SyntaxError there, raised when its file loads, so
# the server never starts. Express's router (path-to-regexp 8) checks route
# parameter names with \p{ID_Start} and \p{ID_Continue}: here they become
# classes without them — ASCII letters, digits, _ and $ as before, and any
# character past U+00A9, where the Unicode ones would pick and choose. The
# names it checks are this server's own routes' (":id"), all ASCII.
node - "$work/backend/node_modules/path-to-regexp/dist/index.js" <<'JS'
const fs = require('fs');
const file = process.argv[2];
if (!fs.existsSync(file)) process.exit(0);   // no longer a dependency: nothing to patch
const START = '$_A-Za-z\\u00aa-\\uffff';
const CONTINUE = '$\\u200c\\u200d0-9A-Z_a-z\\u00aa-\\uffff';
const swaps = [
  ['const ID_START = /^[$_\\p{ID_Start}]$/u;', `const ID_START = /^[${START}]$/u;`],
  ['const ID_CONTINUE = /^[$\\u200c\\u200d\\p{ID_Continue}]$/u;', `const ID_CONTINUE = /^[${CONTINUE}]$/u;`],
  ['const ID = /^[$_\\p{ID_Start}][$\\u200c\\u200d\\p{ID_Continue}]*$/u;', `const ID = /^[${START}][${CONTINUE}]*$/u;`],
];
let src = fs.readFileSync(file, 'utf8');
for (const [from, to] of swaps) {
  if (!src.includes(from)) {
    console.error(`path-to-regexp changed: "${from}" isn't in ${file} — update pack-solo-server.sh`);
    process.exit(1);
  }
  src = src.replace(from, to);
}
fs.writeFileSync(file, src);
JS

# Anything else with \p{ — a dependency bump, new server code — stops the
# build here rather than the server on the phone.
if found="$(grep -rl --include='*.js' --include='*.cjs' --include='*.mjs' '\\p{' "$work/backend")"; then
  echo "Unicode property escapes (\\p{…}) in the server for Solo — its Node has no ICU, so these would stop it starting:" >&2
  echo "$found" | sed "s|$work/||" >&2
  exit 1
fi

version="$(cd "$work" && find backend -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -c1-16)"

mkdir -p "$assets"
rm -f "$assets/server.zip"
(cd "$work" && zip -qr -X "$assets/server.zip" backend)
printf '%s\n' "$version" > "$assets/server.version"
echo "server.zip $version ($(du -h "$assets/server.zip" | cut -f1)) in $assets"
