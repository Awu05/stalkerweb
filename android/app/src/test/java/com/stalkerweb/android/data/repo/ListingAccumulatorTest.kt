package com.stalkerweb.android.data.repo

import com.stalkerweb.android.data.api.VodItem
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

// Series → All is thousands of titles read in batches: each batch adds only
// what's new, what's shown is redrawn at most every 2 s, and sorting works
// each title's key out once — with the same order as before.
class ListingAccumulatorTest {
    @Test fun `adds only titles not seen before`() {
        val acc = ListingAccumulator()
        assertEquals(2, acc.add(listOf(VodItem("1"), VodItem("2"))))
        assertEquals(1, acc.add(listOf(VodItem("2"), VodItem("3"))))
        assertEquals(listOf("1", "2", "3"), acc.items.map { it.id })
    }

    @Test fun `publishes the first batch, then at most every 2 s, and the last`() {
        assertTrue(shouldPublish(lastPublishedAt = 0, now = 100, complete = false))
        assertFalse(shouldPublish(lastPublishedAt = 1000, now = 2500, complete = false))
        assertTrue(shouldPublish(lastPublishedAt = 1000, now = 3000, complete = false))
        assertTrue(shouldPublish(lastPublishedAt = 1000, now = 1001, complete = true))
    }

    // The order as it was worked out before (VodFilters.kt sortVodItems).
    private fun reference(items: List<VodItem>, sort: String): List<VodItem> = items.sortedWith { a, b ->
        val ta = if (sort == "added") parseAdded(a.added) else null
        val tb = if (sort == "added") parseAdded(b.added) else null
        when {
            ta == null && tb == null -> naturalOrder.compare(a.name, b.name)
            ta == null -> 1
            tb == null -> -1
            else -> tb.compareTo(ta)
        }
    }

    @Test fun `the faster sort gives the same order`() {
        val rnd = Random(42)
        val stems = listOf("Ep ", "ep ", "Épisode ", "Zoë ", "zoe ", "Alpha", "alpha ", "The Office ", "Ñandú ", "24", "007 ", "Crème brûlée ", "")
        val dates = listOf("", "0000-00-00 00:00:00", "2026-10-05 10:00:00", "2026-01-31 15:42:16", "2025-06-01", "2026-10-05 10:00:00")
        val items = List(3000) { i ->
            val n = rnd.nextInt(0, 120)
            val num = if (rnd.nextBoolean()) n.toString() else n.toString().padStart(3, '0')
            VodItem(id = "$i", name = stems[rnd.nextInt(stems.size)] + num + (if (rnd.nextInt(5) == 0) " Part 2" else ""), added = dates[rnd.nextInt(dates.size)])
        }
        for (sort in listOf("name", "added")) {
            assertEquals("sort=$sort", reference(items, sort).map { it.id }, sortVodItems(items, sort).map { it.id })
        }
    }
}
