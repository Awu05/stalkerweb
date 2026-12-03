package com.stalkerweb.android.ui.vod

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.stalkerweb.android.data.api.HomeItem
import com.stalkerweb.android.data.api.HomeRowRef
import com.stalkerweb.android.data.repo.VodRepository
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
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
    val searchError: String? = null,
)

/**
 * VOD Home: the viewer's rows, each read on its own (a slow row never holds up
 * the rest), and its search. Mirrors the web's components/vodHome/HomeView.jsx.
 */
class HomeViewModel(private val vod: VodRepository) : ViewModel() {

    private val _state = MutableStateFlow(HomeState())
    val state: StateFlow<HomeState> = _state.asStateFlow()

    private var rowsJob: Job? = null
    private var myListJob: Job? = null
    private var searchJob: Job? = null

    fun load() {
        rowsJob?.cancel()
        myListJob?.cancel()
        _state.value = _state.value.copy(loading = true, error = null, rows = emptyList(), items = emptyMap())
        rowsJob = viewModelScope.launch {
            val rows = try {
                vod.home()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                _state.value = _state.value.copy(loading = false, error = "Could not load Home.")
                return@launch
            }
            _state.value = _state.value.copy(loading = false, rows = rows, items = rows.associate { it.id to RowLoad.Loading })
            for (row in rows) {
                if (row.id == "mylist") refreshMyList()
                else launch { loadRow(row.id) }
            }
        }
    }

    fun refreshMyList() {
        if (_state.value.rows.none { it.id == "mylist" }) return
        myListJob?.cancel()
        _state.value = _state.value.copy(items = _state.value.items + ("mylist" to RowLoad.Loading))
        myListJob = viewModelScope.launch { loadRow("mylist") }
    }

    private suspend fun loadRow(id: String) {
        val result = try {
            RowLoad.Loaded(vod.homeRow(id))
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            RowLoad.Failed
        }
        currentCoroutineContext().ensureActive()
        _state.value = _state.value.copy(items = _state.value.items + (id to result))
    }

    fun onOpen() {
        load()
        setSearch(_state.value.search)
    }

    fun cancelLoads() {
        rowsJob?.cancel()
        myListJob?.cancel()
        searchJob?.cancel()
    }

    /** The Home search: two characters on, after a 300 ms pause. */
    fun setSearch(q: String) {
        _state.value = _state.value.copy(search = q)
        searchJob?.cancel()
        val term = q.trim()
        // The old results (or the rows) wait behind the spinner while the new search is on its way.
        _state.value = _state.value.copy(results = null, searchError = null)
        if (term.length < 2) return
        searchJob = viewModelScope.launch {
            delay(300)
            try {
                val results = vod.searchHome(term)
                _state.value = _state.value.copy(results = results)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                _state.value = _state.value.copy(searchError = "Could not search Home.")
            }
        }
    }
}
