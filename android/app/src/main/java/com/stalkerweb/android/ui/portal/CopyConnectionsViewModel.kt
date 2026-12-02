package com.stalkerweb.android.ui.portal

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.stalkerweb.android.data.repo.CopyChoice
import com.stalkerweb.android.data.repo.CopyOutcome
import com.stalkerweb.android.data.repo.ServerRepository
import com.stalkerweb.android.data.repo.SettingsRepository
import com.stalkerweb.android.data.repo.OWN_SERVER_MESSAGE
import com.stalkerweb.android.data.repo.connectionsToCopy
import com.stalkerweb.android.data.repo.isLoopback
import com.stalkerweb.android.data.repo.isThisServer
import com.stalkerweb.android.data.repo.copyConnections
import com.stalkerweb.android.data.repo.copyErrorMessage
import com.stalkerweb.android.data.repo.copyResultMessage
import com.stalkerweb.android.data.repo.serverAddress
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

enum class CopyStep { Address, Choose, Done }

data class CopyState(
    val step: CopyStep = CopyStep.Address,
    val choice: CopyChoice? = null,
    val selected: Set<Int> = emptySet(),   // indexes into choice.toCopy
    val busy: Boolean = false,
    val error: String? = null,
    val result: String? = null,
    val copied: Boolean = false,
)

/**
 * Solo: copies IPTV connections from another StalkerWeb server into Solo's
 * own (CopyConnectionsDialog). Only reads from that server.
 */
class CopyConnectionsViewModel(
    private val server: ServerRepository,
    private val settings: SettingsRepository,
) : ViewModel() {
    private val _state = MutableStateFlow(CopyState())
    val state: StateFlow<CopyState> = _state.asStateFlow()

    // The lookup or copy running now: closing the dialog cancels it, so it can't
    // write into the next opening (reset).
    private var job: Job? = null

    /** Reads [address]'s connections and offers those Solo doesn't have. */
    fun look(address: String, key: String) {
        if (_state.value.busy) return
        if (isLoopback(serverAddress(address))) {
            _state.value = _state.value.copy(error = OWN_SERVER_MESSAGE)
            return
        }
        _state.value = _state.value.copy(busy = true, error = null)
        job = viewModelScope.launch {
            // Solo's own list first, and not as "none" when it can't be read: every connection would look new.
            val existing = try {
                server.ownProfiles()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.value = _state.value.copy(busy = false, error = "Couldn't read this app's own connections. Try again.")
                return@launch
            }
            try {
                val source = server.profilesFrom(serverAddress(address), key)
                val choice = connectionsToCopy(source, existing)
                _state.value = when {
                    isThisServer(source, existing) -> _state.value.copy(busy = false, error = OWN_SERVER_MESSAGE)
                    source.isEmpty() -> CopyState(step = CopyStep.Done, result = "That server has no IPTV connections.")
                    choice.toCopy.isEmpty() -> CopyState(step = CopyStep.Done, result = copyResultMessage(CopyOutcome(0, choice.alreadyHere.size)))
                    else -> CopyState(step = CopyStep.Choose, choice = choice, selected = choice.toCopy.indices.toSet())
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.value = _state.value.copy(busy = false, error = copyErrorMessage(e, keyGiven = key.isNotBlank()))
            }
        }
    }

    fun toggle(index: Int) {
        val s = _state.value
        _state.value = s.copy(selected = if (index in s.selected) s.selected - index else s.selected + index)
    }

    /** Saves the ticked connections into Solo, in the order listed. */
    fun copy() {
        val s = _state.value
        val choice = s.choice ?: return
        if (s.busy || s.selected.isEmpty()) return
        _state.value = s.copy(busy = true)
        job = viewModelScope.launch {
            val chosen = choice.toCopy.filterIndexed { i, _ -> i in s.selected }
            val outcome = copyConnections(chosen, skipped = choice.alreadyHere.size) { settings.createProfile(it) }
            _state.value = CopyState(step = CopyStep.Done, result = copyResultMessage(outcome), copied = outcome.copied > 0)
        }
    }

    /** From the list back to the address, keeping what was typed (the dialog holds it). */
    fun back() { if (!_state.value.busy) _state.value = CopyState() }

    /** Ready for the next time the dialog opens: a lookup still running is dropped. */
    fun reset() {
        job?.cancel()
        job = null
        _state.value = CopyState()
    }
}
