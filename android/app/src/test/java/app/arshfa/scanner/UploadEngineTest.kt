package app.arshfa.scanner

import app.arshfa.scanner.data.ActiveEndpoint
import app.arshfa.scanner.data.PageQueueState
import app.arshfa.scanner.data.PageQueueStore
import app.arshfa.scanner.data.UploadAuthContext
import app.arshfa.scanner.data.UploadEngine
import app.arshfa.scanner.protocol.HealthResponse
import app.arshfa.scanner.protocol.ProtocolConstants
import app.arshfa.scanner.protocol.SessionMode
import app.arshfa.scanner.protocol.TransportKind
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.test.runTest
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.util.Locale

class UploadEngineTest {
    @get:Rule
    val tempFolder = TemporaryFolder()

    private lateinit var server: MockWebServer
    private lateinit var queueStore: PageQueueStore
    private lateinit var engine: UploadEngine
    private lateinit var auth: UploadAuthContext

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        queueStore = PageQueueStore(tempFolder.newFolder("uploads"))
        engine = UploadEngine(OkHttpClient(), queueStore)
        auth = UploadAuthContext(
            endpoint = ActiveEndpoint(
                host = "127.0.0.1",
                port = server.port,
                transport = TransportKind.USB,
                health = HealthResponse(ok = true, protocolVersion = 1, stationName = "Test", port = server.port)
            ),
            scannerId = "7c9e6679-7425-40de-944b-e07fc1f90ae7",
            pairingToken = "arshfa_tok_9f8a7b6c5d4e3f2a1b0c9d8e",
            sessionMode = SessionMode.SHARED
        )
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun uploadsWithCanonicalHeadersAndCleansUpAfterAck() = runTest {
        val pageId = "550e8400-e29b-41d4-a716-446655440000"
        val entry = queueStore.enqueueBytes(byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte()), pageId = pageId, rotation = 90)
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"ack":true,"page_id":"$pageId","session_id":"shared","duplicate":true,"sequence":3,"received_at":"2026-12-21T16:06:55Z"}""")
        )

        val result = engine.drainPending(auth)
        assertEquals(1, result.uploadedCount)
        assertFalse(result.authRejected)

        val recorded = server.takeRequest()
        assertEquals(ProtocolConstants.PATH_PAGES, recorded.path)
        assertEquals(auth.scannerId, recorded.getHeader(ProtocolConstants.HEADER_SCANNER_ID))
        assertEquals(auth.pairingToken, recorded.getHeader(ProtocolConstants.HEADER_PAIRING_TOKEN))
        assertEquals(pageId, recorded.getHeader(ProtocolConstants.HEADER_PAGE_ID))
        assertEquals("90", recorded.getHeader(ProtocolConstants.HEADER_ROTATION))
        assertEquals("usb", recorded.getHeader(ProtocolConstants.HEADER_TRANSPORT))
        assertEquals("shared", recorded.getHeader(ProtocolConstants.HEADER_SESSION_MODE))

        assertFalse("Staged file must be deleted after confirmed ACK", queueStore.getFile(entry).exists())
        val finalEntry = queueStore.snapshot().first()
        assertEquals(PageQueueState.ACKED, finalEntry.state)
        assertTrue(finalEntry.duplicateAck)
        assertEquals(3, finalEntry.sequence)
    }

    @Test
    fun keepsFileWhenStationReturnsKicked403() = runTest {
        val pageId = "22222222-2222-4222-8222-222222222222"
        val entry = queueStore.enqueueBytes(byteArrayOf(1, 2, 3), pageId = pageId)
        server.enqueue(
            MockResponse()
                .setResponseCode(403)
                .setBody("""{"ack":false,"code":"SCANNER_KICKED","error":"Scanner access revoked."}""")
        )

        val result = engine.drainPending(auth)
        assertEquals(0, result.uploadedCount)
        assertTrue(result.authRejected)
        assertTrue("Staged file must survive 403 rejection", queueStore.getFile(entry).exists())
        assertEquals(PageQueueState.AUTH_REJECTED, queueStore.snapshot().first().state)
    }

    @Test
    fun keepsFileOnMismatchedPageIdAckOrServer500() = runTest {
        val pageId = "33333333-3333-4333-8333-333333333333"
        val entry = queueStore.enqueueBytes(byteArrayOf(1, 2, 3), pageId = pageId)
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"ack":true,"page_id":"99999999-9999-4999-8999-999999999999","session_id":"shared","duplicate":false,"sequence":1,"received_at":"2026-12-21T16:06:55Z"}""")
        )

        val result = engine.drainPending(auth)
        assertEquals(0, result.uploadedCount)
        assertTrue(queueStore.getFile(entry).exists())
        assertEquals(PageQueueState.QUEUED_OFFLINE, queueStore.snapshot().first().state)
    }

    @Test
    fun headersRemainAsciiLowercaseUnderTurkishLocale() = runTest {
        val previous = Locale.getDefault()
        try {
            Locale.setDefault(Locale.forLanguageTag("tr-TR"))
            val pageId = "44444444-4444-4444-8444-444444444444"
            queueStore.enqueueBytes(byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte()), pageId = pageId)
            server.enqueue(
                MockResponse()
                    .setResponseCode(200)
                    .setBody("""{"ack":true,"page_id":"$pageId","session_id":"shared","duplicate":false,"sequence":1,"received_at":"2026-12-21T16:06:55Z"}""")
            )
            val result = engine.drainPending(
                auth.copy(
                    endpoint = auth.endpoint.copy(transport = TransportKind.WIFI),
                    sessionMode = SessionMode.INDIVIDUAL
                )
            )
            assertEquals(1, result.uploadedCount)
            val recorded = server.takeRequest()
            assertEquals("wifi", recorded.getHeader(ProtocolConstants.HEADER_TRANSPORT))
            assertEquals("individual", recorded.getHeader(ProtocolConstants.HEADER_SESSION_MODE))
        } finally {
            Locale.setDefault(previous)
        }
    }

    @Test
    fun concurrentDrainPendingNeverDoubleUploadsSamePage() = runTest {
        val pageId = "66666666-6666-4666-8666-666666666666"
        queueStore.enqueueBytes(byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte()), pageId = pageId)
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBodyDelay(150, TimeUnit.MILLISECONDS)
                .setBody("""{"ack":true,"page_id":"$pageId","session_id":"shared","duplicate":false,"sequence":1,"received_at":"2026-12-21T16:06:55Z"}""")
        )

        val results = listOf(
            async { engine.drainPending(auth) },
            async { engine.drainPending(auth) },
            async { engine.drainPending(auth) }
        ).awaitAll()

        assertEquals(1, results.sumOf { it.uploadedCount })
        assertEquals(1, server.requestCount)
    }

    @Test
    fun exponentialBackoffCapsAt15Seconds() {
        assertEquals(500L, engine.computeBackoffMs(1))
        assertEquals(1_000L, engine.computeBackoffMs(2))
        assertEquals(2_000L, engine.computeBackoffMs(3))
        assertEquals(4_000L, engine.computeBackoffMs(4))
        assertEquals(8_000L, engine.computeBackoffMs(5))
        assertEquals(15_000L, engine.computeBackoffMs(6))
        assertEquals(15_000L, engine.computeBackoffMs(12))
    }
}
