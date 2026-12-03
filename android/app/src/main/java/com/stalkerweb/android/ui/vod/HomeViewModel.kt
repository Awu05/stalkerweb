package com.stalkerweb.android.ui.vod

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.stalkerweb.android.data.api.HomeItem
import com.stalkerweb.android.data.api.HomeRowRef
import com.stalkerweb.android.data.repo.VodRepository
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/** One row's titles as they arrive (backend routes/vodHome.js answers one row at a time). */
sealed interface RowLoad {
    data object Loading : RowLoad
    data class Loaded(val items: List<HomeItem>) : RowLoad
    data object Failed : RowLoad
}

data class HomeState(
    val rows: List<HomeRowRef> = emptyList(),
    val items: Map<String, RowLoad> = emptyMap(),
    val loading: Boolean = false,
    val error: String? = null,
    val search: String = "",
    /** Search results once they're in; null when not searching. */
    val results: List<HomeItem>? = null,
)

/**
 * VOD Home: the viewer's rows, each read on its own (a slow row never holds up
 * the rest), and its search. Mirrors the web's components/vodHome/HomeView.jsx.
 */
class HomeViewModel(private val vod: VodRepository) : ViewModel() {

    private val _state = MutableStateFlow(HomeState())
    val state: StateFlow<HomeState> = _state.asStateFlow()

    private var rowsJob: Job? = null
    private var searchJob: Job? = null

    fun load() {
        rowsJob?.cancel()
        _state.value = _state.value.copy(loading = true, error = null)
        rowsJob = viewModelScope.launch {
            val rows = vod.home()
            if (rows.isEmpty()) {
                _state.value = _state.value.copy(loading = false, error = "Couldn't load Home.", rows = emptyList(), items = emptyMap())
                return@launch
            }
            _state.value = _state.value.copy(loading = false, rows = rows, items = rows.associate { it.id to RowLoad.Loading })
            for (row in rows) {
                launch {
                    val items = vod.homeRow(row.id)
                    _state.value = _state.value.copy(items = _state.value.items + (row.id to RowLoad.Loaded(items)))
                }
            }
        }
    }

    /** The Home search: two characters on, after a 300 ms pause. */
    fun setSearch(q: String) {
        _state.value = _state.value.copy(search = q)
        searchJob?.cancel()
        val term = q.trim()
        // The old results (or the rows) wait behind the spinner while the new search is on its way.
        _state.value = _state.value.copy(results = null)
        if (term.length < 2) return
        searchJob = viewModelScope.launch {
            delay(300)
            val items = vod.searchHome(term)
            _state.value = _state.value.copy(results = items)
        }
    }
}
