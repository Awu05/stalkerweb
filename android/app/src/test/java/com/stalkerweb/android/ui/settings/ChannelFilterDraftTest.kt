package com.stalkerweb.android.ui.settings

import com.squareup.moshi.Moshi
import com.squareup.moshi.kotlin.reflect.KotlinJsonAdapterFactory
import com.stalkerweb.android.data.api.ApiClient
import com.stalkerweb.android.data.api.ViewerDetails
import com.stalkerweb.android.data.api.ViewerFiltersRequest
import kotlinx.coroutines.runBlocking
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

class ChannelFilterDraftTest {
    private val initial = ChannelFilterDraft(ViewerDetails("a", disabledLanguages = listOf("FR", "DE")))

    @Test fun legacyLanguageEditsKeepOtherPendingChanges() {
        val edits = FilterEdits(initial)
        edits.edit { it.changeVisibility(listOf("Sports"), emptyList(), vod = false, name = "Sports", show = false) }
        assertEquals(ViewerFiltersRequest(disabledGenres = listOf("Sports")), edits.next())
        val first = edits.draft

        edits.edit { it.showLanguage("FR") }
        edits.edit { it.showLanguage("DE") }
        edits.finish(first)

        assertEquals(listOf("Sports"), edits.draft.hidden.genres)
        assertEquals(emptyList<String>(), edits.draft.hidden.languages)
        assertEquals(ViewerFiltersRequest(disabledLanguages = emptyList()), edits.next())
    }

    @Test fun newCategoriesUseTheDraftWhileSaving() {
        val edits = FilterEdits(initial)
        edits.edit { it.changeVisibility(emptyList(), listOf("Movies"), vod = true, name = "Movies", show = false) }
        val first = edits.draft
        edits.next()
        edits.refresh(initial)
        assertEquals(setOf("Series"), edits.draft.shownCategories(listOf("Movies", "Series")))

        edits.edit { it.changeVisibility(emptyList(), listOf("Movies", "Series"), vod = true, name = "Series", show = false) }
        edits.finish(first)
        assertEquals(ViewerFiltersRequest(disabledVodCategories = listOf("Movies", "Series")), edits.next())
    }

    @Test fun aFailedSaveRestoresTheConfirmedChoice() {
        val edits = FilterEdits(initial)
        edits.edit { it.copy(showAdult = true) }
        assertEquals(ViewerFiltersRequest(showAdult = true), edits.next())
        edits.finish(null)
        assertFalse(edits.draft.showAdult)
        assertNull(edits.next())
    }

    @Test fun aLaterEditDoesNotResubmitAFailedChoice() {
        val edits = FilterEdits(initial)
        edits.edit { it.copy(showAdult = true) }
        edits.next()
        edits.edit { it.showLanguage("FR") }
        edits.finish(null)

        assertFalse(edits.draft.showAdult)
        assertEquals(ViewerFiltersRequest(disabledLanguages = listOf("DE")), edits.next())
    }

    @Test fun theRequestKeepsTheOriginalViewerAndOmitsUntouchedFilters() = runBlocking {
        val base = "http://example.test"
        var activeViewer = "a"
        var sentViewer: String? = null
        var sentBody: String? = null
        val client = ApiClient.httpClient({ base }, { null }, { activeViewer }, null, null)
            .newBuilder().addInterceptor { chain ->
                val request = chain.request()
                sentViewer = request.header("X-Viewer")
                sentBody = okio.Buffer().apply { request.body?.writeTo(this) }.readUtf8()
                Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(200).message("OK")
                    .body("""{"id":"a","showAdult":true}""".toResponseBody("application/json".toMediaType())).build()
            }.build()
        val api = ApiClient.create(base, client)
        val target = FilterTarget(base, activeViewer, activeViewer)
        activeViewer = "b"

        assertEquals("a", api.saveMyFilters(target.viewerId, ViewerFiltersRequest(showAdult = true)).id)
        assertEquals("a", sentViewer)
        assertEquals("""{"showAdult":true}""", sentBody)
    }
}
