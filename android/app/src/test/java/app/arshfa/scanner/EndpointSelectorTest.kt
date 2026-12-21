package app.arshfa.scanner

import app.arshfa.scanner.data.EndpointSelector
import app.arshfa.scanner.protocol.QrPairingPayload
import app.arshfa.scanner.protocol.TransportKind
import kotlinx.coroutines.test.runTest
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

class EndpointSelectorTest {
    private lateinit var server: MockWebServer
    private lateinit var selector: EndpointSelector

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        selector = EndpointSelector(OkHttpClient())
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun prefersUsbLoopbackWhenHealthy() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"ok":true,"protocol_version":1,"station_name":"مكتب الإدارة","port":${server.port},"session_mode":"individual","approved_scanners":1,"max_scanners":4}""")
        )
        val paired = QrPairingPayload(
            v = 1,
            host = "192.0.2.10",
            port = server.port,
            pairingToken = "arshfa_tok_9f8a7b6c5d4e3f2a1b0c9d8e",
            stationName = "مكتب الإدارة"
        )
        val chosen = selector.selectBestEndpoint(paired, usbPort = server.port)
        assertNotNull(chosen)
        assertEquals(TransportKind.USB, chosen!!.transport)
        assertEquals("127.0.0.1", chosen.host)
        assertEquals("مكتب الإدارة", chosen.health.stationName)
    }

    @Test
    fun rejectsUnhealthyOrWrongVersionHealthPayload() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"ok":true,"protocol_version":99,"station_name":"Old","port":${server.port}}""")
        )
        val health = selector.probeHealth("127.0.0.1", server.port)
        assertNull(health)
    }

    @Test
    fun fallsBackToWifiWhenUsbUnavailable() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"ok":true,"protocol_version":1,"station_name":"Wi-Fi Desk","port":${server.port},"session_mode":"shared","approved_scanners":2,"max_scanners":4}""")
        )
        val paired = QrPairingPayload(
            v = 1,
            host = server.hostName,
            port = server.port,
            pairingToken = "arshfa_tok_9f8a7b6c5d4e3f2a1b0c9d8e",
            stationName = "Wi-Fi Desk"
        )
        // Use an unreachable port for USB loopback so it falls back to paired Wi-Fi server
        val chosen = selector.selectBestEndpoint(paired, usbPort = 1)
        assertNotNull(chosen)
        assertEquals(TransportKind.WIFI, chosen!!.transport)
        assertEquals(server.hostName, chosen.host)
    }
}
