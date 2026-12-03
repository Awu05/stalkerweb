package com.stalkerweb.android.ui.vod

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.stalkerweb.android.data.api.HomeItem
import com.stalkerweb.android.data.api.HomeRowRef
import com.stalkerweb.android.ui.components.EmptyState
import com.stalkerweb.android.ui.components.PosterTile
import com.stalkerweb.android.ui.components.SearchField
import com.stalkerweb.android.ui.components.tvFocus
import com.stalkerweb.android.ui.theme.SwColors
import com.stalkerweb.android.ui.utils.rememberIsTV

/**
 * VOD Home: the viewer's rows, each loaded on its own so a slow row never holds
 * up the rest, and Home's search - the same page as the web's
 * components/vodHome/HomeView.jsx. A title opens by its player link when it
 * carries one (Continue Watching, Recently Watched), as a normal title
 * otherwise. My List's "See all" opens the page's My List view, passed in whole
 * so this file needn't know the library's grid, with a Home button back.
 */
@Composable
fun HomeScreen(
    state: HomeState,
    onOpen: (HomeItem) -> Unit,
    onSearch: (String) -> Unit,
    onLoad: () -> Unit,
    myList: @Composable () -> Unit,
) {
    val isTV = rememberIsTV()
    val screenHeightDp = LocalConfiguration.current.screenHeightDp
    var view by rememberSaveable { mutableStateOf("rows") }

    // The first tile of the first row that arrives: where a remote starts.
    val firstLoaded = state.rows.firstOrNull { (state.items[it.id] as? RowLoad.Loaded)?.items?.isNotEmpty() == true }
    val firstFocus = remember { FocusRequester() }
    var focusDone by remember { mutableStateOf(false) }
    LaunchedEffect(firstLoaded?.id) {
        if (isTV && firstLoaded != null && !focusDone) {
            withFrameNanos { }
            focusDone = runCatching { firstFocus.requestFocus() }.isSuccess
        }
    }

    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            SearchField(
                state.search,
                { q -> view = "rows"; onSearch(q) },
                "Search.",
                Modifier.weight(1f),
            )
            if (state.search.trim().length < 2 && view == "rows") {
                TextButton(onClick = { view = "mylist" }, modifier = Modifier.tvFocus(RoundedCornerShape(8.dp))) {
                    Text("My List")
                }
            }
        }
        val q = state.search.trim()
        val error = state.error
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val sizes = posterSizesFor(isTV, screenHeightDp, maxWidth.value.toInt(), maxHeight.value.toInt())
            val tileWidth = sizes.rowDp.dp
            when {
                // Searching: results replace the rows (and My List), as on the web.
                q.length >= 2 && state.searchError != null -> Column(Modifier.padding(16.dp)) {
                    Text(state.searchError, color = SwColors.Live)
                    TextButton(onClick = { onSearch(state.search) }) { Text("Retry") }
                }
                q.length >= 2 -> SearchResults(state.results, sizes.columns, onOpen)
                view == "mylist" -> Column(Modifier.fillMaxSize()) {
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        TextButton(onClick = { view = "rows" }, modifier = Modifier.tvFocus(RoundedCornerShape(8.dp))) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, null, Modifier.height(16.dp))
                            Text("Home")
                        }
                        Text("/", color = SwColors.Muted)
                        Text("My List", style = MaterialTheme.typography.titleSmall, color = SwColors.Text)
                    }
                    Box(Modifier.weight(1f)) { myList() }
                }
                state.loading -> HomeLoading(tileWidth)
                error != null -> Column(
                    Modifier.fillMaxSize().padding(32.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterVertically),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(error, color = SwColors.Muted)
                    TextButton(onClick = onLoad) { Text("Retry") }
                }
                state.rows.isEmpty() -> EmptyState(Icons.Default.Movie, "No Home rows are enabled.")
                else -> HomeRowsList(state, tileWidth, firstLoaded?.id, firstFocus, onOpen, onLoad) { view = "mylist" }
            }
        }
    }
}

/** The rows, in the viewer's order; a row still loading shows grey boxes, failed rows offer a retry. */
@Composable
private fun HomeRowsList(
    state: HomeState,
    tileWidth: Dp,
    firstRowId: String?,
    firstFocus: FocusRequester,
    onOpen: (HomeItem) -> Unit,
    onRetry: () -> Unit,
    onSeeAllMyList: () -> Unit,
) {
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(vertical = 4.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        items(state.rows, key = { it.id }) { row ->
            when (val load = state.items[row.id] ?: RowLoad.Loading) {
                RowLoad.Loading -> HomeRowLoading(row.title, tileWidth)
                is RowLoad.Loaded -> if (load.items.isNotEmpty()) {
                    HomeRowContent(
                        row, load.items, tileWidth, onOpen,
                        firstFocus = if (row.id == firstRowId) firstFocus else null,
                        onSeeAll = if (row.id == "mylist") onSeeAllMyList else null,
                    )
                }
                RowLoad.Failed -> Row(
                    Modifier.fillMaxWidth().padding(horizontal = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("Could not load " + row.title, color = SwColors.Live, modifier = Modifier.weight(1f))
                    TextButton(onClick = onRetry) { Text("Retry") }
                }
            }
        }
    }
}

@Composable
private fun HomeRowContent(
    row: HomeRowRef,
    entries: List<HomeItem>,
    tileWidth: Dp,
    onOpen: (HomeItem) -> Unit,
    firstFocus: FocusRequester?,
    onSeeAll: (() -> Unit)?,
) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            Modifier.padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(row.title, style = MaterialTheme.typography.titleSmall, color = SwColors.Text)
            if (onSeeAll != null) {
                TextButton(onClick = onSeeAll, modifier = Modifier.tvFocus(RoundedCornerShape(8.dp))) {
                    Text("See all", style = MaterialTheme.typography.labelSmall, color = SwColors.Muted)
                }
            }
        }
        LazyRow(
            horizontalArrangement = Arrangement.spacedBy(14.dp),
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 2.dp),
        ) {
            itemsIndexed(entries, key = { _, item -> item.key.ifBlank { "${item.type}:${item.id}" } }) { index, item ->
                PosterTile(
                    title = item.name,
                    year = item.line ?: item.year,
                    posterUrl = item.screenshotUrl,
                    isHD = item.isHD,
                    onClick = { onOpen(item) },
                    modifier = Modifier.width(tileWidth)
                        .then(if (index == 0 && firstFocus != null) Modifier.focusRequester(firstFocus) else Modifier),
                    progress = item.progress?.toFloat(),
                    watched = item.finished,
                )
            }
        }
    }
}

/** A row on its way: its heading and six grey posters, as on the web. */
@Composable
private fun HomeRowLoading(title: String, tileWidth: Dp) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (title.isNotEmpty()) {
            Text(title, style = MaterialTheme.typography.titleSmall, color = SwColors.Text, modifier = Modifier.padding(horizontal = 12.dp))
        } else {
            Box(
                Modifier.padding(horizontal = 12.dp).width(120.dp).height(14.dp)
                    .clip(RoundedCornerShape(7.dp)).background(SwColors.Surface2),
            )
        }
        Row(
            Modifier.padding(horizontal = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            repeat(6) {
                Box(Modifier.width(tileWidth).aspectRatio(2f / 3f).clip(RoundedCornerShape(8.dp)).background(SwColors.Surface2))
            }
        }
    }
}

@Composable
private fun HomeLoading(tileWidth: Dp) {
    Column(
        Modifier.fillMaxSize().padding(vertical = 4.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        repeat(3) { HomeRowLoading("", tileWidth) }
    }
}

/** Home's search results: a grid of the same tiles; nothing while the search is on its way. */
@Composable
private fun SearchResults(results: List<HomeItem>?, columns: Int, onOpen: (HomeItem) -> Unit) {
    when {
        results == null -> Box(Modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator() }
        results.isEmpty() -> EmptyState(Icons.Default.Movie, "No titles match.")
        else -> LazyVerticalGrid(
            columns = GridCells.Fixed(columns),
            contentPadding = PaddingValues(GRID_PADDING_DP.dp),
            horizontalArrangement = Arrangement.spacedBy(GRID_GAP_DP.dp),
            verticalArrangement = Arrangement.spacedBy(GRID_GAP_DP.dp),
            modifier = Modifier.fillMaxSize(),
        ) {
            items(results, key = { it.key.ifBlank { "${it.type}:${it.id}" } }) { item ->
                PosterTile(
                    title = item.name,
                    year = item.line ?: item.year,
                    posterUrl = item.screenshotUrl,
                    isHD = item.isHD,
                    onClick = { onOpen(item) },
                    progress = item.progress?.toFloat(),
                    watched = item.finished,
                )
            }
        }
    }
}
