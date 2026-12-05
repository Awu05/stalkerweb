package com.stalkerweb.android.ui.utils

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import com.stalkerweb.android.StalkerWebApp

@Composable
fun rememberIsTV(): Boolean {
    val app = LocalContext.current.applicationContext as StalkerWebApp
    return remember(app) { app.isTvDevice }
}
