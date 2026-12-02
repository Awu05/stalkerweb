package com.stalkerweb.android.ui.portal

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.stalkerweb.android.data.repo.hostOf
import com.stalkerweb.android.ui.components.PasswordEye
import com.stalkerweb.android.ui.components.TvTextField
import com.stalkerweb.android.ui.components.passwordTransformation
import com.stalkerweb.android.ui.components.tvFocus
import com.stalkerweb.android.ui.components.tvKeyboardOptions

/**
 * Solo: copy IPTV connections from another StalkerWeb server — its address
 * (and access key), then which of its connections, then how it went.
 * [onClose] says whether anything was copied, so the caller can reload.
 */
@Composable
fun CopyConnectionsDialog(viewModel: CopyConnectionsViewModel, onClose: (copied: Boolean) -> Unit) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    // Kept here, not in the ViewModel, so Back from the list finds them as typed.
    var address by remember { mutableStateOf("") }
    var key by remember { mutableStateOf("") }
    var keyShown by remember { mutableStateOf(false) }
    val firstFocus = remember { FocusRequester() }
    fun close() { val copied = state.copied; viewModel.reset(); onClose(copied) }

    // On each step, and back to the address after an error (a TV remote has nothing focused otherwise).
    LaunchedEffect(state.step, state.error) { runCatching { firstFocus.requestFocus() } }

    when (state.step) {
        CopyStep.Address -> AlertDialog(
            onDismissRequest = ::close,
            title = { Text("Copy from a StalkerWeb server") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Copies IPTV connections from another StalkerWeb server into this app. Nothing changes on that server.")
                    TvTextField(address, { address = it }, singleLine = true, keyboardOptions = tvKeyboardOptions(KeyboardOptions(keyboardType = KeyboardType.Uri)),
                        label = { Text("Server address") }, placeholder = { Text("192.168.1.5:8983") },
                        modifier = Modifier.fillMaxWidth().focusRequester(firstFocus))
                    TvTextField(key, { key = it }, singleLine = true, keyboardOptions = tvKeyboardOptions(),
                        label = { Text("Access key (if it has one)") },
                        visualTransformation = passwordTransformation(keyShown),
                        trailingIcon = { PasswordEye(keyShown) { keyShown = !keyShown } },
                        modifier = Modifier.fillMaxWidth())
                    state.error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
                }
            },
            confirmButton = {
                // Not disabled while busy: on a TV that would drop the remote focus (look() ignores a second press).
                Button(onClick = { viewModel.look(address, key) }, enabled = address.isNotBlank()) {
                    Text(if (state.busy) "Looking…" else "Next")
                }
            },
            dismissButton = { TextButton(onClick = ::close) { Text("Cancel") } },
        )

        CopyStep.Choose -> {
            val choice = state.choice ?: return
            AlertDialog(
                // Not while copying: closing would leave it half done, and the list unreloaded.
                onDismissRequest = { if (!state.busy) close() },
                title = { Text("Connections on that server") },
                text = {
                    Column(Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        choice.toCopy.forEachIndexed { i, p ->
                            val checked = i in state.selected
                            Row(
                                Modifier.fillMaxWidth()
                                    .let { if (i == 0) it.focusRequester(firstFocus) else it }
                                    .tvFocus(RoundedCornerShape(8.dp))
                                    .clickable { viewModel.toggle(i) }
                                    .padding(horizontal = 4.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Checkbox(checked = checked, onCheckedChange = { viewModel.toggle(i) })
                                Column(Modifier.weight(1f)) {
                                    Text(p.name.ifBlank { p.portal }, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Text("${hostOf(p.portal)} · ${p.mac}", style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                            }
                        }
                        if (choice.alreadyHere.isNotEmpty()) {
                            Text("${choice.alreadyHere.size} already here, not shown", style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        if (choice.repeated.isNotEmpty()) {
                            Text("${choice.repeated.size} listed there more than once, shown once", style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                },
                confirmButton = {
                    Button(onClick = viewModel::copy, enabled = state.selected.isNotEmpty()) {
                        Text(if (state.busy) "Copying…" else "Copy")
                    }
                },
                dismissButton = { TextButton(onClick = viewModel::back) { Text("Back") } },
            )
        }

        CopyStep.Done -> AlertDialog(
            onDismissRequest = ::close,
            title = { Text("Copy from a StalkerWeb server") },
            text = { Text(state.result.orEmpty()) },
            confirmButton = { Button(onClick = ::close, modifier = Modifier.focusRequester(firstFocus)) { Text("Close") } },
        )
    }
}
