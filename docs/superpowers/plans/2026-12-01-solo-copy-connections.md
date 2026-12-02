# Solo: Copy IPTV Connections Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In Solo, copy chosen IPTV connections from a StalkerWeb server (address + optional access key) into Solo's own server.

**Architecture:** Pure rules in `data/repo/CopyConnections.kt` (address cleanup, what to copy, duplicates, messages, the copy loop), unit-tested. A thin `CopyConnectionsViewModel` drives a dialog (`ui/portal/CopyConnectionsDialog.kt`) opened from Solo's empty Portal screen and from Settings → IPTV connections. The source server is read with the existing `StalkerApi.create(baseUrl, accessKey).getProfiles()`; connections are saved with the existing `createProfile`. No backend change.

**Tech Stack:** Kotlin, Jetpack Compose (Material 3), Retrofit/Moshi, JUnit 4 unit tests (`app/src/test`).

**Spec:** `docs/superpowers/specs/2026-12-01-solo-copy-connections-design.md`

## Global Constraints

- Solo only: shown when `BuildConfig.IS_SOLO`; the remote app is unchanged.
- Never writes to the source server: only `GET api/profiles` there.
- Copied: every connection field; each saved with `id = ""` (the server makes a new one). Not copied: `disabledGenres`, `disabledLanguages` (saved empty).
- Duplicate = same `normalizePortal(portal)` (ConnectionLabel.kt) and same MAC ignoring case, against Solo's connections and within the source list.
- Nothing connects on its own after copying.
- Works with a TV remote: the dialog's first field takes focus; every control reachable by D-pad.
- No local Android SDK on the dev machine: Kotlin is built and unit-tested by CI (`gh workflow run ci.yml --ref <branch>`; it runs `:app:testMobileRemoteDebugUnitTest :app:testMobileSoloDebugUnitTest` and builds all APKs).

## Review Focus

- An address typed the way people type it on a TV (`192.168.1.5:8983`, a trailing `/`, `https://…`) reaches the server. Task 1: `serverAddress` test.
- A server with an access key, asked without one or with a wrong one, says "needs its access key" / "the access key was refused", not a generic failure. Task 1: `copyErrorMessage` test.
- Two connections in the source that differ only by `/c/` or MAC case are copied once. Task 1: `connectionsToCopy` test.
- A save that fails partway reports how many were copied and the error, never "Copied N" for all. Task 1: `copyConnections` test.
- An address that answers but isn't StalkerWeb (a router page, Solo's own port) says so. Task 1: `copyErrorMessage` test for a parse error and a 404.

---

### Task 1: Copy rules

**Files:**
- Create: `android/app/src/main/java/com/stalkerweb/android/data/repo/CopyConnections.kt`
- Test: `android/app/src/test/java/com/stalkerweb/android/data/repo/CopyConnectionsTest.kt`

**Interfaces:**
- Consumes: `Profile` (data/api/Models.kt), `normalizePortal(url: String): String` (ConnectionLabel.kt).
- Produces:
  - `fun serverAddress(input: String): String`
  - `data class CopyChoice(val toCopy: List<Profile>, val alreadyHere: List<Profile>)`
  - `fun connectionsToCopy(source: List<Profile>, existing: List<Profile>): CopyChoice`
  - `fun forCopy(p: Profile): Profile`
  - `data class CopyOutcome(val copied: Int, val skipped: Int, val error: String? = null)`
  - `suspend fun copyConnections(chosen: List<Profile>, skipped: Int, save: suspend (Profile) -> Unit): CopyOutcome`
  - `fun copyResultMessage(o: CopyOutcome): String`
  - `fun copyErrorMessage(e: Throwable): String`

- [ ] **Step 1: Write the failing tests** (`CopyConnectionsTest`, JUnit 4, `runBlocking` for the suspend one)

```kotlin
@Test fun `an address gets http and loses trailing slashes`() {
    assertEquals("http://192.168.1.5:8983", serverAddress(" 192.168.1.5:8983/ "))
    assertEquals("https://tv.example.com", serverAddress("https://tv.example.com//"))
}
@Test fun `copies everything but the id and the viewer filters`() {
    val p = Profile(id = "prof_1", name = "IPTV 2", portal = "http://a.tv/c/", mac = "00:1A:79:00:00:01", login = "u", password = "pw",
        deviceId = "D1", deviceIdSource = "mac", sendDeviceId = false, uid = "U", disabledGenres = listOf("X"), disabledLanguages = listOf("Y"))
    assertEquals(p.copy(id = "", disabledGenres = emptyList(), disabledLanguages = emptyList()), forCopy(p))
}
@Test fun `skips what Solo already has, and source duplicates, by portal and MAC`() {
    val here = Profile(id = "s1", portal = "http://a.tv/c/", mac = "00:1a:79:00:00:01")
    val same = Profile(id = "d1", portal = "http://a.tv", mac = "00:1A:79:00:00:01")
    val new1 = Profile(id = "d2", portal = "http://b.tv/c/", mac = "00:1A:79:00:00:02")
    val new1Again = Profile(id = "d3", portal = "http://b.tv/", mac = "00:1a:79:00:00:02")
    val c = connectionsToCopy(listOf(same, new1, new1Again), listOf(here))
    assertEquals(listOf(new1), c.toCopy)
    assertEquals(listOf(same, new1Again), c.alreadyHere)
}
@Test fun `a save that fails partway reports what was copied`() = runBlocking {
    var n = 0
    val o = copyConnections(listOf(Profile("a"), Profile("b"), Profile("c")), skipped = 1) { if (++n == 2) throw IOException("closed") }
    assertEquals(CopyOutcome(copied = 1, skipped = 1, error = "Couldn't reach Solo's server: closed"), o)
    assertEquals("Copied 1, skipped 1 already here. Stopped: Couldn't reach Solo's server: closed", copyResultMessage(o))
}
@Test fun `result messages`() {
    assertEquals("Copied 2.", copyResultMessage(CopyOutcome(2, 0)))
    assertEquals("Copied 2, skipped 1 already here.", copyResultMessage(CopyOutcome(2, 1)))
    assertEquals("Nothing to copy: all 3 are already here.", copyResultMessage(CopyOutcome(0, 3)))
}
@Test fun `errors in plain words`() {
    assertEquals("This server needs its access key.", copyErrorMessage(httpError(401, "{}")))
    assertEquals("The access key was refused.", copyErrorMessage(httpError(403, "{}")))
    assertEquals("Couldn't reach that server. Check the address, and that it's on.", copyErrorMessage(ConnectException("refused")))
    assertEquals("That address isn't a StalkerWeb server.", copyErrorMessage(JsonDataException("Expected BEGIN_OBJECT")))
    assertEquals("That address isn't a StalkerWeb server.", copyErrorMessage(httpError(404, "Not Found")))
}
```
`httpError(code, body)` is a test helper: `HttpException(Response.error<Any>(code, body.toResponseBody("application/json".toMediaType())))`.

- [ ] **Step 2: Commit, push the branch and run CI; expect the unit tests not to compile** (`unresolved reference: serverAddress`).

Run: `git push -u origin feat/solo-copy-connections && gh workflow run ci.yml --ref feat/solo-copy-connections`
Expected: `build-apk` fails in "Unit tests".

- [ ] **Step 3: Implement the eight declarations above in `CopyConnections.kt`**

`serverAddress`: trim, add `http://` when there's no `://`, drop trailing `/`. `connectionsToCopy` keys on `normalizePortal(portal) + "|" + mac.uppercase()`, walking `source` in order; a key seen in `existing` or earlier in `source` goes to `alreadyHere`. `copyConnections` saves `forCopy(p)` for each in order and stops at the first throw: an `IOException` gives `error = "Couldn't reach Solo's server: " + e.message`, anything else `copyErrorMessage(e)`. `copyResultMessage`: the three forms in the tests, plus " Stopped: <error>" when `error` is set. `copyErrorMessage`: `HttpException` 401 → access key needed, 403 → refused, any other code and `JsonDataException`/`JsonEncodingException` → not a StalkerWeb server; `IOException` → couldn't reach; anything else → "Couldn't copy: <message>".

- [ ] **Step 4: Commit, push and run CI; expect the unit tests to pass.**

Run: `git push && gh workflow run ci.yml --ref feat/solo-copy-connections`
Expected: `build-apk` passes "Unit tests" (`CopyConnectionsTest`, 6 tests).

Commits:

```bash
git add android/app/src/test/java/com/stalkerweb/android/data/repo/CopyConnectionsTest.kt
git commit -m "test(solo): rules for copying IPTV connections from a StalkerWeb server"
git add android/app/src/main/java/com/stalkerweb/android/data/repo/CopyConnections.kt
git commit -m "feat(solo): rules for copying IPTV connections from a StalkerWeb server"
```

### Task 2: The copy dialog, in Solo's Portal screen and Settings

**Files:**
- Modify: `android/app/src/main/java/com/stalkerweb/android/data/repo/ServerRepository.kt` (next to `testServerUrl`)
- Create: `android/app/src/main/java/com/stalkerweb/android/ui/portal/CopyConnectionsViewModel.kt`
- Create: `android/app/src/main/java/com/stalkerweb/android/ui/portal/CopyConnectionsDialog.kt`
- Modify: `android/app/src/main/java/com/stalkerweb/android/ui/portal/PortalScreen.kt` (the empty-profiles branch, ~line 129)
- Modify: `android/app/src/main/java/com/stalkerweb/android/ui/settings/SettingsScreen.kt` (IPTV connections card, ~line 411)
- Modify: `android/app/src/main/java/com/stalkerweb/android/MainActivity.kt` (the ViewModel factories, ~lines 229 and 265)

**Interfaces:**
- Consumes: Task 1's `serverAddress`, `CopyChoice`, `connectionsToCopy`, `copyConnections`, `copyResultMessage`, `copyErrorMessage`; `SettingsRepository.createProfile(p: Profile)`; `ServerRepository.getProfiles(): ProfilesResponse` (Solo's own).
- Produces:
  - `suspend fun ServerRepository.profilesFrom(url: String, accessKey: String?): List<Profile>`: `StalkerApi.create(url, accessKey?.trim()?.ifEmpty { null }).getProfiles().profiles`; throws on failure (no `runCatching`).
  - `class CopyConnectionsViewModel(server: ServerRepository, settings: SettingsRepository) : ViewModel()` with `val state: StateFlow<CopyState>` and `fun look(address: String, key: String)`, `fun toggle(index: Int)`, `fun copy()`, `fun back()`.
  - `data class CopyState(val step: CopyStep = CopyStep.Address, val choice: CopyChoice? = null, val selected: Set<Int> = emptySet(), val busy: Boolean = false, val error: String? = null, val result: String? = null, val copied: Boolean = false)`; `enum class CopyStep { Address, Choose, Done }`.
  - `@Composable fun CopyConnectionsDialog(viewModel: CopyConnectionsViewModel, onClose: (copied: Boolean) -> Unit)`.

- [ ] **Step 1: Add `profilesFrom` and the ViewModel.** `look` sets busy, fetches `profilesFrom(serverAddress(address), key)` and Solo's `server.getProfiles().profiles`, builds `connectionsToCopy`, selects every index of `toCopy`, moves to `Choose`; on a throw stays on `Address` with `error = copyErrorMessage(e)`. A source with no connections goes to `Done` with "That server has no IPTV connections."; one whose connections are all here goes to `Done` with `copyResultMessage(CopyOutcome(0, alreadyHere.size))`. `copy` runs `copyConnections(selected entries in list order, skipped = alreadyHere.size) { settings.createProfile(it) }` and moves to `Done` with `result = copyResultMessage(outcome)`, `copied = outcome.copied > 0`. `back` returns from `Choose` to `Address`, keeping what was typed.

- [ ] **Step 2: Add the dialog** (an `AlertDialog`, like `ProfileDialog` in SettingsScreen.kt).
  - `Address`: title "Copy from a StalkerWeb server"; text "Copies IPTV connections from another StalkerWeb server into this app. Nothing changes on that server."; fields "Server address" (placeholder `192.168.1.5:8983`, takes focus) and "Access key (if it has one)" (masked); buttons Cancel / Next (Next disabled while busy or the address is blank); `error` under the fields in the error color.
  - `Choose`: title "Connections on that server"; one row per `toCopy` entry: a checkbox, `name.ifBlank { portal }`, and under it the portal's host and the MAC; a line "N already here, not shown" when `alreadyHere` isn't empty; buttons Back / Copy (Copy disabled with nothing selected or while busy).
  - `Done`: the `result` text and Close, which calls `onClose(state.copied)`.

- [ ] **Step 3: Open it in Solo.** In `PortalScreen`'s empty branch, when `BuildConfig.IS_SOLO`: the text "No IPTV connections yet." and a button "Copy from a StalkerWeb server", which takes the first focus there; the remote keeps today's text. In Settings → IPTV connections, when `BuildConfig.IS_SOLO`, an `OutlinedButton` "Copy from a server" after Add. On close with `copied`, the Portal screen calls `viewModel.refresh()` and Settings reloads its profiles. Build `CopyConnectionsViewModel(container.server, container.settings)` the way MainActivity builds the other ViewModels, and hand it to both screens.

- [ ] **Step 4: Commit, push and run CI; expect every job to pass.**

```bash
git add android/app/src/main/java/com/stalkerweb/android
git commit -m "feat(solo): copy IPTV connections from a StalkerWeb server, from the Portal screen and Settings"
git push && gh workflow run ci.yml --ref feat/solo-copy-connections
```
Expected: all jobs succeed, including the Solo and remote APK builds.

- [ ] **Step 5: Try it on BlueStacks.** Install the run's `stalkerweb-solo-mobile-debug` APK (`HD-Adb.exe -s emulator-5554 install -r <apk>`; uninstall first if the signatures differ). On the Portal screen: Copy from a StalkerWeb server → the Docker server's LAN address (and key) → all connections listed and ticked → Copy → "Copied N." → they're listed; connect to one and play a channel. A second time: "Nothing to copy: all N are already here." A wrong key: "The access key was refused."
