package com.stalkerweb.android.ui.settings

import com.stalkerweb.android.data.api.ViewerDetails
import com.stalkerweb.android.data.api.ViewerFiltersRequest
import com.stalkerweb.android.data.repo.FiltersToSave
import com.stalkerweb.android.data.repo.filtersToSave
import com.stalkerweb.android.data.repo.shownWith
import com.stalkerweb.android.data.repo.titleKey

internal data class FilterTarget(val serverUrl: String, val selectedViewerId: String?, val viewerId: String)

internal data class ChannelFilterDraft(val hidden: FiltersToSave, val showAdult: Boolean) {
    constructor(viewer: ViewerDetails) : this(
        FiltersToSave(viewer.disabledGenres, viewer.disabledVodCategories, viewer.disabledLanguages),
        viewer.showAdult,
    )

    fun shownGenres(genres: List<String>) = shownWith(genres, hidden.genres, hidden.languages)
    fun shownCategories(categories: List<String>) = shownWith(categories, hidden.vodCategories, hidden.languages, ::titleKey)

    fun changeVisibility(
        genres: List<String>, categories: List<String>, vod: Boolean, name: String?, show: Boolean,
    ): ChannelFilterDraft {
        val visibleGenres = shownGenres(genres)
        val visibleCategories = shownCategories(categories)
        val visible = if (vod) visibleCategories else visibleGenres
        val next = when {
            name == null -> if (show) (if (vod) categories else genres).toSet() else emptySet()
            show -> visible + name
            else -> visible - name
        }
        if (next == visible) return this
        return copy(hidden = filtersToSave(
            hidden.genres, hidden.vodCategories, hidden.languages,
            genres, if (vod) visibleGenres else next,
            categories, if (vod) next else visibleCategories,
        ))
    }

    fun showLanguage(language: String) = copy(hidden = hidden.copy(languages = hidden.languages - language))

    fun changesSince(saved: ChannelFilterDraft) = ViewerFiltersRequest(
        disabledGenres = hidden.genres.takeUnless { it == saved.hidden.genres },
        disabledVodCategories = hidden.vodCategories.takeUnless { it == saved.hidden.vodCategories },
        disabledLanguages = hidden.languages.takeUnless { it == saved.hidden.languages },
        showAdult = showAdult.takeUnless { it == saved.showAdult },
    )
}

internal data class ViewerFilterDraft(val target: FilterTarget, val filters: ChannelFilterDraft)

internal class FilterEdits(initial: ChannelFilterDraft) {
    private var confirmed = initial
    private val pending = mutableListOf<(ChannelFilterDraft) -> ChannelFilterDraft>()
    var draft = initial
        private set
    var saving = false
        private set

    fun edit(change: (ChannelFilterDraft) -> ChannelFilterDraft): Boolean {
        val next = change(draft)
        if (next == draft) return false
        pending += change
        draft = next
        return true
    }

    fun next(): ViewerFiltersRequest? {
        pending.clear()
        if (draft == confirmed) return null
        saving = true
        return draft.changesSince(confirmed)
    }

    fun finish(saved: ChannelFilterDraft?) {
        if (saved != null) confirmed = saved
        draft = pending.fold(confirmed) { filters, change -> change(filters) }
        saving = false
    }

    fun refresh(saved: ChannelFilterDraft) {
        if (!saving && pending.isEmpty()) {
            confirmed = saved
            draft = saved
        }
    }
}
