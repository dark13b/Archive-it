package app.arshfa.scanner

import app.arshfa.scanner.data.PageQueueState
import app.arshfa.scanner.data.PageQueueStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class PageQueueStoreTest {
    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun enqueueIsIdempotentAndPersistsAcrossRestart() {
        val dir = tempFolder.newFolder("queue1")
        var now = 1000L
        val store1 = PageQueueStore(dir, clockMs = { now })

        val first = store1.enqueueBytes(byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte()), pageId = "550e8400-e29b-41d4-a716-446655440000")
        val dup = store1.enqueueBytes(byteArrayOf(1, 2, 3), pageId = "550e8400-e29b-41d4-a716-446655440000")
        assertEquals(first.pageId, dup.pageId)
        assertEquals(1, store1.snapshot().size)
        assertTrue(store1.getFile(first).exists())

        // Simulate process killed while page was UPLOADING
        store1.markUploading(first.pageId)
        assertEquals(PageQueueState.UPLOADING, store1.snapshot().first().state)

        // New instance recovers UPLOADING -> QUEUED_OFFLINE automatically
        now = 2000L
        val store2 = PageQueueStore(dir, clockMs = { now })
        val recovered = store2.snapshot().first()
        assertEquals(PageQueueState.QUEUED_OFFLINE, recovered.state)
        assertEquals(1, recovered.attempts)
        assertTrue(store2.getFile(recovered).exists())
    }

    @Test
    fun stagedFileDeletedOnlyAfterConfirmedAck() {
        val dir = tempFolder.newFolder("queue2")
        var now = 1000L
        val store = PageQueueStore(dir, clockMs = { now })
        val page = store.enqueueBytes(byteArrayOf(1, 2, 3, 4), pageId = "11111111-1111-4111-8111-111111111111")

        // Retryable failure keeps file intact and defers nextRetryAtMs
        store.markUploading(page.pageId)
        store.markRetryScheduled(page.pageId, backoffMs = 5_000L, error = "Wi-Fi drop")
        assertTrue(store.getFile(page).exists())
        assertNull(store.nextUploadable(nowMs = 2000L))
        assertNotNull(store.nextUploadable(nowMs = 6500L))

        // Auth rejection keeps file intact
        store.markAuthRejected(page.pageId, "Kicked")
        assertTrue(store.getFile(page).exists())
        assertEquals(PageQueueState.AUTH_REJECTED, store.snapshot().first().state)

        // Releasing for immediate retry moves back to QUEUED_OFFLINE
        store.releaseForImmediateRetry(includeAuthRejected = true)
        assertEquals(PageQueueState.QUEUED_OFFLINE, store.snapshot().first().state)

        // Confirmed ACK deletes staged file immediately
        store.markAcked(page.pageId, sequence = 1, sessionId = "shared", duplicate = false)
        assertFalse(store.getFile(page).exists())
        assertEquals(PageQueueState.ACKED, store.snapshot().first().state)
        assertEquals(1, store.snapshot().first().sequence)
        assertEquals(0, store.pendingCount())
    }
}
