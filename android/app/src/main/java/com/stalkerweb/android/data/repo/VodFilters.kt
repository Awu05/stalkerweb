package com.stalkerweb.android.data.repo

import com.stalkerweb.android.data.api.VodCategory
import com.stalkerweb.android.data.api.VodItem
import java.text.CollationKey
import java.text.Collator
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.util.Locale

// The VOD page's filters, sorting and filter choices — a port of
// frontend/src/lib/vodFilters.js. The portal can only search and sort, so a
// filter reads the whole category (/api/vod/listing) and filters it here.

data class VodFilterState(
    val genre: String = "",
    val year: String = "",        // a year ("2025") or a decade ("2010s", "Older")
    val minRating: Double = 0.0,
    val addedDays: Int = 0,
    val hd: Boolean = false,
    val unwatched: Boolean = false,
) {
    val isActive: Boolean get() = genre.isNotEmpty() || year.isNotEmpty() || minRating > 0 || addedDays > 0 || hd || unwatched
}

data class FilterOptions(
    val genres: List<String>,
    val years: List<String>,
    val hasRating: Boolean,
    val hasHD: Boolean,
    val hasAdded: Boolean = false,   // some titles carry a date added
) {
    /**
     * Also offers the filters that are on, with their choice — while a listing is
     * still being read, or in a category without that value, a filter in use
     * mustn't vanish from the bar (only "Clear" could turn it off then).
     */
    fun withChosen(f: VodFilterState) = copy(
        genres = if (f.genre.isNotEmpty() && f.genre !in genres) genres + f.genre else genres,
        years = if (f.year.isNotEmpty() && f.year !in years) years + f.year else years,
        hasRating = hasRating || f.minRating > 0,
        hasHD = hasHD || f.hd,
        hasAdded = hasAdded || f.addedDays > 0,
    )
}

/** Titles shown a step at a time while filtering (as the web's VOD page). */
const val SHOW_STEP = 140

/** How many to show after "more": another step, unless all [total] are shown already. */
fun nextVisibleCount(current: Int, total: Int): Int = if (current < total) current + SHOW_STEP else current

private fun yearOf(year: String): Int? = Regex("""^\s*(\d+)""").find(year)?.groupValues?.get(1)?.toIntOrNull()

/** "2020s" … "1980s", "Older" for anything before 1980, or null. */
fun decadeOf(year: String): String? {
    val y = yearOf(year) ?: return null
    if (y < 1900) return null
    return if (y < 1980) "Older" else "${y / 10 * 10}s"
}

private fun isDecade(sel: String) = sel == "Older" || sel.endsWith("s")

private fun yearMatches(item: VodItem, sel: String): Boolean =
    if (isDecade(sel)) decadeOf(item.year) == sel else yearOf(item.year)?.toString() == sel

/** The portal's "2026-10-05 10:00:00" (local time) as epoch ms, or null. */
fun parseAdded(added: String): Long? {
    val s = added.trim().replace(' ', 'T')
    // Empty, or the portals' "0000-00-00 00:00:00": no date (without throwing to find out).
    if (s.isEmpty() || s.startsWith("0000")) return null
    return runCatching { LocalDateTime.parse(s).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli() }
        .recoverCatching { LocalDate.parse(s).atStartOfDay(ZoneId.of("UTC")).toInstant().toEpochMilli() }
        .getOrNull()
}

private val collator: Collator = Collator.getInstance(Locale.ROOT).apply { strength = Collator.PRIMARY }

/** Names in natural order, ignoring case and accents: "Title 9" before "Title 10". */
private val CHUNKS = Regex("""\d+|\D+""")
private fun chunksOf(s: String): List<String> = CHUNKS.findAll(s).map { it.value }.toList()

val naturalOrder: Comparator<String> = Comparator { a, b -> compareChunks(chunksOf(a), chunksOf(b)) }

private fun compareChunks(xs: List<String>, ys: List<String>): Int {
    for (i in 0 until minOf(xs.size, ys.size)) {
        val x = xs[i]; val y = ys[i]
        val c = if (x[0].isDigit() && y[0].isDigit()) {
            val nx = x.trimStart('0'); val ny = y.trimStart('0')
            if (nx.length != ny.length) nx.length - ny.length else nx.compareTo(ny)
        } else collator.compare(x, y)
        if (c != 0) return c
    }
    return xs.size - ys.size
}

// A name chunk ready to compare: a digit run by its value, anything else (and
// a digit run against a word) by its collation key — what compareChunks does,
// worked out once per title instead of on every comparison.
private class ChunkKey(val digits: String?, val key: CollationKey)

private fun keysOf(name: String, by: Collator): List<ChunkKey> =
    chunksOf(name).map { c -> ChunkKey(if (c[0].isDigit()) c.trimStart('0') else null, by.getCollationKey(c)) }

// Sorting and the filter choices run off the main thread (VodViewModel), several
// at once while typing: each takes its own copy of the collator (an ICU one on
// Android, not documented as safe to share between threads).
private fun ownCollator(): Collator = collator.clone() as Collator

private fun compareKeys(xs: List<ChunkKey>, ys: List<ChunkKey>): Int {
    for (i in 0 until minOf(xs.size, ys.size)) {
        val x = xs[i]; val y = ys[i]
        val dx = x.digits; val dy = y.digits
        val c = if (dx != null && dy != null) {
            if (dx.length != dy.length) dx.length - dy.length else dx.compareTo(dy)
        } else x.key.compareTo(y.key)
        if (c != 0) return c
    }
    return xs.size - ys.size
}

/** "name": A–Z; "added": newest first, undated titles last by name. */
fun sortVodItems(items: List<VodItem>, sort: String): List<VodItem> {
    // Each title's name keys and date worked out once, not on every comparison
    // (Series → All sorts thousands of titles).
    val by = ownCollator()
    return items.map { Triple(it, keysOf(it.name, by), if (sort == "added") parseAdded(it.added) else null) }
        .sortedWith { (_, na, ta), (_, nb, tb) ->
            when {
                ta == null && tb == null -> compareKeys(na, nb)
                ta == null -> 1
                tb == null -> -1
                else -> tb.compareTo(ta)
            }
        }
        .map { it.first }
}

/** The titles passing every filter. [watched]: ids started or finished; [search]: part of the name. */
fun applyVodFilters(items: List<VodItem>, f: VodFilterState, watched: Set<String>, search: String, now: Long = System.currentTimeMillis()): List<VodItem> {
    val q = search.trim().lowercase()
    val since = if (f.addedDays > 0) now - f.addedDays * 24L * 60 * 60 * 1000 else null
    return items.filter { item ->
        (q.isEmpty() || item.name.lowercase().contains(q)) &&
            (f.genre.isEmpty() || f.genre in item.genres) &&
            (f.year.isEmpty() || yearMatches(item, f.year)) &&
            (f.minRating <= 0 || item.rating >= f.minRating) &&
            (since == null || (parseAdded(item.added)?.let { it >= since } ?: false)) &&
            (!f.hd || item.isHD) &&
            (!f.unwatched || item.id !in watched)
    }
}

private const val MAX_SINGLE_YEARS = 12
private fun decadeRank(d: String) = if (d == "Older") -1 else d.dropLast(1).toInt()

/** What the titles offer — a filter with nothing to pick isn't shown. */
fun filterOptions(items: List<VodItem>): FilterOptions {
    val genres = linkedSetOf<String>()   // as spelled: the filter matches genres exactly
    val years = mutableSetOf<Int>()
    val decades = mutableSetOf<String>()
    var hasRating = false
    var hasHD = false
    var hasAdded = false
    for (item in items) {
        genres.addAll(item.genres)
        decadeOf(item.year)?.let { d -> decades.add(d); yearOf(item.year)?.let(years::add) }
        if (item.rating > 0) hasRating = true
        if (item.isHD) hasHD = true
        if (!hasAdded && parseAdded(item.added) != null) hasAdded = true
    }
    val yearChoices = if (years.size <= MAX_SINGLE_YEARS) years.sortedDescending().map { it.toString() }
                      else decades.sortedByDescending(::decadeRank)
    return FilterOptions(genres.sortedWith(ownCollator()), yearChoices, hasRating, hasHD, hasAdded)
}

// ── Categories ────────────────────────────────────────────────────────────────

/** The "All"s the server adds to Movies or Series when the portal's own can't be shown (backend routes/vod.js). */
val COMBINED_ALL_IDS = setOf("movies:all", "series:all")

/** Where a tab opens: the portal's "All", else the first real category — never an added "All" (it reads every category in full). */
fun defaultCategory(cats: List<VodCategory>): VodCategory? {
    val real = cats.filter { it.id !in COMBINED_ALL_IDS }
    return real.firstOrNull { it.id == "*" } ?: real.firstOrNull { it.title.trim().equals("all", true) } ?: real.firstOrNull() ?: cats.firstOrNull()
}

/**
 * The list read again (the server's can change: an update, categories hidden, another portal):
 * null keeps what's open — it's still listed, or it's My List ([keep]) — else where the tab opens.
 */
fun categoryAfterRefresh(selected: VodCategory?, cats: List<VodCategory>, keep: Set<String> = emptySet()): VodCategory? =
    if (selected != null && (selected.id in keep || cats.any { it.id == selected.id })) null else defaultCategory(cats)
