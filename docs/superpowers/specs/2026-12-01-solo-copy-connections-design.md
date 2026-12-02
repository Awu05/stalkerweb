# Solo: copy IPTV connections from a StalkerWeb server

## Why

The owner is moving from the Docker server to StalkerWeb Solo on an Nvidia
Shield. Solo has no web UI, so today every connection (portal, MAC, login,
device IDs, signatures) has to be typed in with a TV remote. Solo's Portal
screen even says "Add one from the stalkerweb web UI", which Solo doesn't have.

## Goal

From Solo, copy chosen IPTV connections from an existing StalkerWeb server
into Solo's own server, without moving any file.

## Non-goals

- Favorites, watch history, settings, viewers: only connections.
- Copying from Solo back to a server, or between two Solo devices.
- A file export/import (considered: approach B below).
- The remote app: it already uses its server's connections.

## Anti-goals

- Changing anything on the source server: copying only reads from it.
- Duplicating a connection Solo already has.

## Approaches

- **A. Solo copies them straight from the server (chosen).** Enter the
  server's address (and access key, if it has one); Solo reads its
  connections and saves the chosen ones locally. No file, nothing new on the
  server side. The Shield must reach the server on the network.
- **B. Export a file in the web UI, import it in Solo.** Works offline and
  doubles as a backup, but the file has to be got onto the Shield, and Android
  TV's file picker is awkward with a remote.
- **C. Both.** More to build; only worth it if backups are wanted too.
- (A QR code was dropped: a TV has no camera.)

The owner picked A: on a TV, typing one address beats moving a file.

## Design (as approved)

- **Where:** in Solo only —
  - the Portal screen while Solo has no connections, replacing the
    "Add one from the stalkerweb web UI" line (the first-launch path);
  - Settings → IPTV connections, any time.
- **Flow:** server address + access key (optional) → Solo fetches the source's
  `GET /api/profiles` → a list with checkboxes, all ticked, showing each
  connection's name and portal host → **Copy** saves the ticked ones through
  Solo's own `POST /api/profiles`.
- **Copied:** everything that makes a connection work — portal, MAC, login,
  password, token, serial number, device IDs and their source, the "send
  device ID" switches, signatures, UID, time zone, language, connection
  timeout. Each gets a new id in Solo.
- **Not copied:** channel filters (disabledGenres, disabledLanguages): they
  belong to viewers now, and `GET /api/profiles` only reports the asking
  viewer's in their place.
- **Duplicates:** a connection with the same portal and MAC as one already in
  Solo is skipped; the result says so ("Copied 2, skipped 1 already here").
  Portals compare as the web UI's normalizePortal does; MACs case-insensitively.
- **After:** the copied connections appear in Solo's list; the user connects
  to one as usual. Nothing connects on its own.
- **Errors:** a wrong address, a wrong or missing access key, or an
  unreachable server show a plain message on the same screen.

## Constraints

- Uses the app's existing client for any server address
  (`StalkerApi.create(baseUrl, accessKey)`, already used to test a server in
  Setup), `getProfiles` and `createProfile`. No backend change.
- Works with a TV remote (D-pad focus) and on a phone.

## Left to the builder

- Screen layout and wording, within the app's existing Settings and Portal styles.
- Whether the address field remembers the last address typed.
- Timeouts for reaching the source server.
