package com.stalkerweb.android

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PictureInPictureParams
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.util.Rational
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.stalkerweb.android.crash.CrashReporter
import com.stalkerweb.android.solo.DownloadPublisher
import com.stalkerweb.android.data.api.AppEvent
import com.stalkerweb.android.data.repo.PlayerParams
import com.stalkerweb.android.data.repo.mayRestartForAccess
import com.stalkerweb.android.data.repo.startupOpensPortal
import com.stalkerweb.android.data.update.UpdateManager
import com.stalkerweb.android.reminders.ReminderReceiver
import com.stalkerweb.android.ui.downloads.DownloadsScreen
import com.stalkerweb.android.ui.downloads.DownloadsViewModel
import com.stalkerweb.android.ui.recordings.RecordingsScreen
import com.stalkerweb.android.ui.recordings.RecordingsViewModel
import com.stalkerweb.android.ui.guide.GuideScreen
import com.stalkerweb.android.ui.guide.GuideViewModel
import com.stalkerweb.android.ui.settings.SettingsScreen
import com.stalkerweb.android.ui.settings.SettingsViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.MutableStateFlow
import com.stalkerweb.android.ui.shell.AppShell
import com.stalkerweb.android.ui.shell.ShellViewModel
import com.stalkerweb.android.ui.viewers.ViewerPickerScreen
import com.stalkerweb.android.ui.channels.ChannelViewModel
import com.stalkerweb.android.ui.crash.CrashReportDialog
import com.stalkerweb.android.ui.player.PlayerViewModel
import com.stalkerweb.android.ui.setup.SetupScreen
import com.stalkerweb.android.ui.setup.StartingScreen
import com.stalkerweb.android.solo.SoloServer
import com.stalkerweb.android.ui.channels.ChannelScreen
import com.stalkerweb.android.ui.player.PlayerScreen
import com.stalkerweb.android.ui.theme.StalkerTheme
import androidx.compose.material3.MaterialTheme
import com.stalkerweb.android.ui.portal.PortalScreen
import com.stalkerweb.android.ui.portal.PortalViewModel
import com.stalkerweb.android.ui.portal.CopyConnectionsViewModel
import com.stalkerweb.android.ui.update.UpdateDialog
import com.stalkerweb.android.ui.update.UpdateViewModel
import com.stalkerweb.android.ui.vod.HomeViewModel
import com.stalkerweb.android.ui.vod.VodPlayerScreen
import com.stalkerweb.android.ui.vod.VodPlayerViewModel
import com.stalkerweb.android.ui.vod.VodScreen
import com.stalkerweb.android.ui.vod.VodViewModel
import java.io.File

/** Solo's server inside the app, as the app waits for it. Always Ready in the remote apps. */
private enum class SoloStart { Starting, Ready, Failed }

class MainActivity : ComponentActivity() {

    private val isTvDevice get() = (application as StalkerWebApp).isTvDevice
    private var shouldEnterPipOnLeave = false
    private val isInPipMode = mutableStateOf(false)

    // File waiting to be installed after the user grants "unknown sources" permission.
    private var pendingInstallFile: File? = null

    // Kept so onResume can call refreshHistory() without capturing a stale reference.
    private var channelViewModel: ChannelViewModel? = null

    /** A channel a reminder notification asked to open (uniqueId to name). */
    private val pendingWatch = MutableStateFlow<Pair<String, String>?>(null)

    private fun takeWatchExtra(intent: Intent?) {
        val id = intent?.getStringExtra(ReminderReceiver.EXTRA_CHANNEL_ID) ?: return
        pendingWatch.value = id to intent.getStringExtra(ReminderReceiver.EXTRA_CHANNEL_NAME).orEmpty()
        intent.removeExtra(ReminderReceiver.EXTRA_CHANNEL_ID)
    }

    // A screen that must see the remote's keys wherever the focus is (RemoteKeys) sees them first.
    override fun dispatchKeyEvent(event: android.view.KeyEvent): Boolean =
        com.stalkerweb.android.ui.utils.RemoteKeys.handler?.invoke(event) == true || super.dispatchKeyEvent(event)

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        takeWatchExtra(intent)
    }

    // Solo, Android 13+: notifications, asked once when its server is first kept
    // running (SoloServer.notificationAsk). Whatever the answer, it isn't asked again.
    private val notificationsLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) {}

    // Launcher for ACTION_MANAGE_UNKNOWN_APP_SOURCES. Fires install as soon as
    // the user grants permission; silently does nothing if they deny.
    private val unknownSourcesLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) {
        // Re-check permission after returning from Settings.
        val file = pendingInstallFile ?: return@registerForActivityResult
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
            packageManager.canRequestPackageInstalls()
        ) {
            pendingInstallFile = null
            launchInstallIntent(file)
        }
        // If still not granted, pendingInstallFile is kept so the dialog's
        // "Install" button can try again.
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        // PIP is a phone/tablet convenience — never enter it on TV.
        if (isTvDevice) return
        if (shouldEnterPipOnLeave && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val params = PictureInPictureParams.Builder()
                .setAspectRatio(Rational(16, 9))
                .build()
            enterPictureInPictureMode(params)
        }
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode)
        isInPipMode.value = isInPictureInPictureMode
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        createNotificationChannel()
        DownloadPublisher.attach(this)
        // Solo: the server in the app is bound while this is on screen (a no-op in the remote apps).
        SoloServer.attach(this)

        val container     = (application as StalkerWebApp).container
        val updateManager = UpdateManager(this)

        if (savedInstanceState == null) takeWatchExtra(intent)

        setContent {
            StalkerTheme {
                val navController = rememberNavController()
                // Overscan padding keeps UI chrome clear of a TV's edge cutoff, but
                // it must not inset the video itself — the player already draws its
                // own edge-safe controls, so shrinking the video by 48dp on every
                // side just makes playback look letterboxed/non-fullscreen.
                val currentRoute = navController.currentBackStackEntryAsState().value?.destination?.route
                // 48dp was well past what TVs actually need for overscan safety
                // (~5% of screen edge, ~24-27dp) and ate a visible chunk of every
                // screen for no reason.
                val overscanPadding = if (isTvDevice && currentRoute != Screen.Player.route && currentRoute != Screen.VodPlayer.route) 24.dp else 0.dp
                Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).padding(overscanPadding)) {
                // Worked out once: recomputed, it flips to Shell after Setup and the rebuilt graph drops "Who's watching?".
                // Solo has its own server, with its own key: never Setup.
                val startDest     = remember { if (BuildConfig.IS_SOLO || (container.server.getServerUrl() != null && !container.guard.blocked)) Screen.Shell.route else Screen.Setup.route }

                // Solo: nothing asks the server inside the app anything until it
                // answers — "Starting…" until then. The screens come once it first
                // has; after a restart (an access problem) "Starting…" covers them.
                var solo by remember { mutableStateOf(if (BuildConfig.IS_SOLO) SoloStart.Starting else SoloStart.Ready) }
                var soloUp by remember { mutableStateOf(!BuildConfig.IS_SOLO) }
                // When a refused key restarted Solo's server: more than a few in a
                // short while and it's the Failed screen, not another restart.
                val accessRestarts = remember { mutableListOf<Long>() }

                val channelVmFactory = remember {
                    object : ViewModelProvider.Factory {
                        @Suppress("UNCHECKED_CAST")
                        override fun <T : ViewModel> create(modelClass: Class<T>): T =
                            ChannelViewModel(container.live, container.server, container.viewers, container.prefs) as T
                    }
                }
                val playerVmFactory = remember {
                    object : ViewModelProvider.Factory {
                        @Suppress("UNCHECKED_CAST")
                        override fun <T : ViewModel> create(modelClass: Class<T>): T =
                            PlayerViewModel(application, container.live, container.stats, container.recordings, container.prefs) as T
                    }
                }
                val updateVmFactory = remember {
                    object : ViewModelProvider.Factory {
                        @Suppress("UNCHECKED_CAST")
                        override fun <T : ViewModel> create(modelClass: Class<T>): T =
                            UpdateViewModel(updateManager) as T
                    }
                }
                val vodVmFactory = remember {
                    object : ViewModelProvider.Factory {
                        @Suppress("UNCHECKED_CAST")
                        override fun <T : ViewModel> create(modelClass: Class<T>): T =
                            VodViewModel(container.vod, container.watch, container.viewers, container.prefs, container.downloads) as T
                    }
                }
                val homeVmFactory = remember {
                    object : ViewModelProvider.Factory {
                        @Suppress("UNCHECKED_CAST")
                        override fun <T : ViewModel> create(modelClass: Class<T>): T =
                            HomeViewModel(container.vod) as T
                    }
                }
                val vodPlayerVmFactory = remember {
                    object : ViewModelProvider.Factory {
                        @Suppress("UNCHECKED_CAST")
                        override fun <T : ViewModel> create(modelClass: Class<T>): T =
                            VodPlayerViewModel(application, container.vod, container.watch, container.links, container.downloads, container.stats, container.prefs, container.viewers) as T
                    }
                }
                val portalVmFactory = remember {
                    object : ViewModelProvider.Factory {
                        @Suppress("UNCHECKED_CAST")
                        override fun <T : ViewModel> create(modelClass: Class<T>): T =
                            PortalViewModel(container.server) as T
                    }
                }
                // Solo: copying connections from a StalkerWeb server (Portal screen and Settings).
                val copyConnectionsVmFactory = remember {
                    object : ViewModelProvider.Factory {
                        @Suppress("UNCHECKED_CAST")
                        override fun <T : ViewModel> create(modelClass: Class<T>): T =
                            CopyConnectionsViewModel(container.server, container.settings) as T
                    }
                }

                val shellVmFactory = remember {
                    object : ViewModelProvider.Factory {
                        @Suppress("UNCHECKED_CAST")
                        override fun <T : ViewModel> create(modelClass: Class<T>): T =
                            ShellViewModel(container.server, container.viewers) as T
                    }
                }
                val guideVmFactory = remember {
                    object : ViewModelProvider.Factory {
                        @Suppress("UNCHECKED_CAST")
                        override fun <T : ViewModel> create(modelClass: Class<T>): T =
                            GuideViewModel(container.guide, container.live, container.reminders, container.viewers, container.recordings) as T
                    }
                }
                val downloadsVmFactory = remember {
                    object : ViewModelProvider.Factory {
                        @Suppress("UNCHECKED_CAST")
                        override fun <T : ViewModel> create(modelClass: Class<T>): T =
                            DownloadsViewModel(container.downloads) as T
                    }
                }
                val recordingsVmFactory = remember {
                    object : ViewModelProvider.Factory {
                        @Suppress("UNCHECKED_CAST")
                        override fun <T : ViewModel> create(modelClass: Class<T>): T =
                            RecordingsViewModel(container.recordings, container.prefs) as T
                    }
                }
                val settingsVmFactory = remember {
                    object : ViewModelProvider.Factory {
                        @Suppress("UNCHECKED_CAST")
                        override fun <T : ViewModel> create(modelClass: Class<T>): T =
                            SettingsViewModel(container.settings, container.server, container.viewers, container.prefs) as T
                    }
                }

                val channelViewModel: ChannelViewModel = viewModel<ChannelViewModel>(factory = channelVmFactory).also { this@MainActivity.channelViewModel = it }
                val playerViewModel:  PlayerViewModel  = viewModel<PlayerViewModel>(factory = playerVmFactory)
                val updateViewModel:  UpdateViewModel  = viewModel<UpdateViewModel>(factory = updateVmFactory)
                val vodViewModel:     VodViewModel     = viewModel<VodViewModel>(factory = vodVmFactory)
                val homeViewModel:    HomeViewModel    = viewModel<HomeViewModel>(factory = homeVmFactory)

                val setupScope = rememberCoroutineScope()
                fun toShell() = navController.navigate(Screen.Shell.route) { popUpTo(0) { inclusive = true } }
                // Solo has one person: never "Who's watching?".
                fun toPicker(required: Boolean) {
                    if (BuildConfig.IS_SOLO) return
                    navController.navigate(Screen.Viewers.go(required)) {
                        if (required) popUpTo(0) { inclusive = true }
                    }
                }

                LaunchedEffect(solo) {
                    if (solo != SoloStart.Starting) return@LaunchedEffect
                    // The key is the app's own: one refused before (a fault) isn't kept back.
                    container.guard.reset()
                    solo = if (SoloServer.awaitReady(container.httpClient)) SoloStart.Ready else SoloStart.Failed
                    if (solo == SoloStart.Ready) {
                        // Refusals from while it was starting (the old Node, a moved port) don't count.
                        container.guard.reset()
                        // What was asked before is read again: the channels (asked for as
                        // the app opened, before the server was up) — and, after a restart, every section.
                        if (soloUp) container.viewers.sectionsChanged() else channelViewModel.load(reset = true)
                        soloUp = true
                    }
                }

                // Startup: who's watching first (as on the web), then whether a portal is connected.
                LaunchedEffect(soloUp) {
                    if (!soloUp) return@LaunchedEffect
                    if (container.server.getServerUrl() == null || container.guard.blocked) return@LaunchedEffect
                    if (!BuildConfig.IS_SOLO && container.viewers.startupChoice().needsPicker) { toPicker(required = true); return@LaunchedEffect }
                    // Asleep isn't disconnected: the channel list's own request wakes the server (PortalState.kt).
                    val status = runCatching { container.server.testConnection() }.getOrNull()
                    if (startupOpensPortal(status)) navController.navigate(Screen.Portal.route)
                }

                // A reminder came due while the app is open: say so here too, with Watch.
                var dueReminder by remember { mutableStateOf<com.stalkerweb.android.data.repo.Reminder?>(null) }
                LaunchedEffect(Unit) { container.reminders.due.collect { dueReminder = it } }
                dueReminder?.let { r ->
                    androidx.compose.material3.AlertDialog(
                        onDismissRequest = { dueReminder = null },
                        title = { androidx.compose.material3.Text("Starting now: ${r.title}") },
                        text = { androidx.compose.material3.Text(r.channelName) },
                        confirmButton = { androidx.compose.material3.Button(onClick = { dueReminder = null; pendingWatch.value = r.channelId to r.channelName }) { androidx.compose.material3.Text("Watch") } },
                        dismissButton = { androidx.compose.material3.TextButton(onClick = { dueReminder = null }) { androidx.compose.material3.Text("Later") } },
                    )
                }

                // A reminder's notification: play its channel once the app is past setup and the picker.
                val watch by pendingWatch.collectAsStateWithLifecycle()
                LaunchedEffect(watch, currentRoute) {
                    val (id, name) = watch ?: return@LaunchedEffect
                    if (currentRoute != Screen.Shell.route && currentRoute != Screen.Player.route) return@LaunchedEffect
                    pendingWatch.value = null
                    navController.navigate(Screen.Player.go(id, name))
                }

                // Problems any request can hit: a deleted viewer, or the access key no longer accepted.
                LaunchedEffect(Unit) {
                    container.events.events.collect { event ->
                        val route = navController.currentBackStackEntry?.destination?.route
                        when (event) {
                            is AppEvent.ViewerGone -> if (route != Screen.Viewers.route) {
                                container.viewers.forget()
                                toPicker(required = true)   // not in Solo: it goes on as the server's own viewer
                            }
                            // Solo: the key is the app's own, so it's the server that's wrong —
                            // started again, with "Starting…" until it answers; never Setup.
                            is AppEvent.AccessProblem -> if (BuildConfig.IS_SOLO) {
                                if (solo == SoloStart.Ready) {
                                    val now = System.currentTimeMillis()
                                    if (mayRestartForAccess(accessRestarts, now)) {
                                        accessRestarts += now
                                        SoloServer.restart()
                                        solo = SoloStart.Starting
                                    } else {
                                        solo = SoloStart.Failed   // restarting didn't help: Try again
                                    }
                                }
                            } else if (route != Screen.Setup.route) {
                                // Leave the shell at once: every request carries the key, and each
                                // wrong one counts toward the server's lockout.
                                navController.navigate(Screen.Setup.go(event.message)) { popUpTo(0) { inclusive = true } }
                            }
                        }
                    }
                }

                // Collect install events from the ViewModel and handle them here
                // where we have a real Activity context and the result launcher.
                LaunchedEffect(updateViewModel) {
                    updateViewModel.installEvent.collect { file ->
                        handleInstall(file)
                    }
                }

                LaunchedEffect(Unit) { updateViewModel.check() }
                UpdateDialog(updateViewModel)

                // Surface a stack trace recorded by the previous run. Read once
                // on first composition so dismissing it doesn't bring it back.
                var crashReport by remember { mutableStateOf(CrashReporter.pendingReport(this@MainActivity)) }
                crashReport?.let { report ->
                    CrashReportDialog(
                        report    = report,
                        onDismiss = {
                            CrashReporter.clear(this@MainActivity)
                            crashReport = null
                        },
                    )
                }

                if (soloUp) NavHost(navController = navController, startDestination = startDest) {

                    composable(
                        Screen.Setup.route,
                        arguments = listOf(navArgument("message") { type = NavType.StringType; defaultValue = "" }),
                    ) { backStack ->
                        // Reachable on first run, from Settings, and after an access-key problem.
                        val fromApp = navController.previousBackStackEntry != null
                        SetupScreen(
                            server       = container.server,
                            startMessage = backStack.arguments?.getString("message")?.takeIf { it.isNotBlank() } ?: container.guard.message,
                            onConnected  = {
                                channelViewModel.load(reset = true)
                                // A new server or key forgot the viewer (ServerRepository.setServerUrl):
                                // ask again — unless the server has no viewers to ask about (an older one).
                                setupScope.launch {
                                    if (container.viewers.startupChoice().needsPicker) toPicker(required = true) else toShell()
                                }
                            },
                            onBack = if (fromApp) ({ navController.popBackStack() }) else null,
                        )
                    }

                    composable(
                        Screen.Viewers.route,
                        arguments = listOf(navArgument("required") { type = NavType.BoolType; defaultValue = false }),
                    ) { backStack ->
                        val required = backStack.arguments?.getBoolean("required") ?: false
                        ViewerPickerScreen(
                            viewers   = container.viewers,
                            required  = required,
                            onChosen  = { toShell() },
                            onClose   = { navController.popBackStack() },
                            onExitApp = { finish() },
                        )
                    }

                    composable(Screen.Shell.route) {
                        val shellViewModel: ShellViewModel = viewModel(factory = shellVmFactory)
                        val reminders by container.reminders.list.collectAsStateWithLifecycle()
                        AppShell(
                            vm = shellViewModel,
                            channels = {
                                ChannelScreen(
                                    viewModel = channelViewModel,
                                    onSelectChannel = { channel -> navController.navigate(Screen.Player.go(channel.uniqueId, channel.name)) },
                                    onOpenPortal = { navController.navigate(Screen.Portal.route) },
                                )
                            },
                            vod = {
                                VodScreen(
                                    viewModel = vodViewModel,
                                    home = homeViewModel,
                                    watch = container.watch,
                                    onPlay = { params -> navController.navigate(Screen.VodPlayer.go(params)) },
                                )
                            },
                            guide = {
                                GuideScreen(
                                    viewModel = viewModel(factory = guideVmFactory),
                                    onWatch = { channel -> navController.navigate(Screen.Player.go(channel.uniqueId, channel.name)) },
                                )
                            },
                            downloads = { DownloadsScreen(viewModel = viewModel(factory = downloadsVmFactory)) },
                            recordings = {
                                RecordingsScreen(
                                    viewModel = viewModel(factory = recordingsVmFactory),
                                    // A finished one plays in the VOD player, from the server's file.
                                    onPlay = { r -> navController.navigate(Screen.VodPlayer.go(PlayerParams(videoId = "", title = r.title.ifBlank { r.channelName }, recordingId = r.id))) },
                                )
                            },
                            settings = {
                                SettingsScreen(
                                    viewModel = viewModel(factory = settingsVmFactory),
                                    updates = updateViewModel,
                                    serverUrl = container.server.getServerUrl(),
                                    onOpenServer = { navController.navigate(Screen.Setup.go()) },
                                    onOwnViewerDeleted = { toPicker(required = true) },
                                    copyConnections = if (BuildConfig.IS_SOLO) viewModel(factory = copyConnectionsVmFactory) else null,
                                )
                            },
                            reminders = reminders,
                            onCancelReminder = container.reminders::remove,
                            onSwitchViewer   = { toPicker(required = false) },
                            onOpenConnection = { navController.navigate(Screen.Portal.route) },
                        )
                    }

                    composable(Screen.Portal.route) {
                        val portalViewModel: PortalViewModel = viewModel(factory = portalVmFactory)
                        PortalScreen(
                            viewModel = portalViewModel,
                            copyConnections = if (BuildConfig.IS_SOLO) viewModel(factory = copyConnectionsVmFactory) else null,
                            onBack    = {
                                // Connecting a portal doesn't touch ChannelViewModel,
                                // which is created once and never reloaded on
                                // navigation — so without this the user returns to
                                // the same "Connect a portal to load channels" empty
                                // state they just came here to fix.
                                // …and VOD and the Guide too, which also show the old portal's.
                                container.viewers.sectionsChanged()
                                if (!navController.popBackStack()) toShell()
                            },
                        )
                    }

                    composable(
                        route = Screen.VodPlayer.route,
                        arguments = listOf(navArgument("params") { type = NavType.StringType; defaultValue = "" }),
                    ) { backStack ->
                        // Scoped to this destination so each opened title gets a fresh VM.
                        val vodPlayerViewModel: VodPlayerViewModel = viewModel(factory = vodPlayerVmFactory)
                        VodPlayerScreen(
                            params    = PlayerParams.parse(backStack.arguments?.getString("params") ?: ""),
                            viewModel = vodPlayerViewModel,
                            onBack    = { navController.popBackStack() },
                        )
                    }

                    composable(
                        route = Screen.Player.route,
                        arguments = listOf(
                            navArgument("channelId")   { type = NavType.StringType },
                            navArgument("channelName") { type = NavType.StringType },
                        ),
                    ) { backStack ->
                        val channelId   = backStack.arguments?.getString("channelId")   ?: ""
                        val channelName = backStack.arguments?.getString("channelName") ?: ""
                        PlayerScreen(
                            channelId        = channelId,
                            channelName      = channelName,
                            viewModel        = playerViewModel,
                            isInPipMode      = isInPipMode.value,
                            onSetPipEnabled  = { shouldEnterPipOnLeave = it },
                            onBack           = { navController.popBackStack() },
                        )
                    }
                }
                if (solo != SoloStart.Ready) StartingScreen(
                    failed  = solo == SoloStart.Failed,
                    onRetry = { accessRestarts.clear(); SoloServer.restart(); solo = SoloStart.Starting },
                )

                // Solo: the one time it asks for notifications, with why. Never in the way.
                val askNotifications by SoloServer.notificationAsk.collectAsStateWithLifecycle()
                if (askNotifications && Build.VERSION.SDK_INT >= 33) {
                    androidx.compose.material3.AlertDialog(
                        onDismissRequest = { SoloServer.notificationAsked() },
                        title = { androidx.compose.material3.Text("Allow notifications?") },
                        text = { androidx.compose.material3.Text("While it plays, casts, downloads or records, StalkerWeb Solo keeps its server running and shows that in a notification. It works the same without.") },
                        confirmButton = {
                            androidx.compose.material3.Button(onClick = {
                                SoloServer.notificationAsked()
                                notificationsLauncher.launch(android.Manifest.permission.POST_NOTIFICATIONS)
                            }) { androidx.compose.material3.Text("Allow") }
                        },
                        dismissButton = { androidx.compose.material3.TextButton(onClick = { SoloServer.notificationAsked() }) { androidx.compose.material3.Text("Not now") } },
                    )
                }
                } // end overscan Box
            }
        }
    }

    override fun onResume() {
        super.onResume()
        // Refresh so "Continue watching" shows channels added during the player session
        channelViewModel?.refreshHistory()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                UpdateManager.CHANNEL_ID,
                UpdateManager.CHANNEL_NAME,
                NotificationManager.IMPORTANCE_LOW,
            ).apply { description = "Update download progress" }
            getSystemService(NotificationManager::class.java)?.createNotificationChannel(channel)
        }
    }

    private fun handleInstall(file: File) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !packageManager.canRequestPackageInstalls()
        ) {
            pendingInstallFile = file
            unknownSourcesLauncher.launch(
                Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:$packageName")
                )
            )
            return
        }
        launchInstallIntent(file)
    }

    private fun launchInstallIntent(file: File) {
        val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
        startActivity(
            Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        )
    }
}
