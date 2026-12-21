package app.arshfa.scanner

import app.arshfa.scanner.data.WsConnectionState
import app.arshfa.scanner.data.WsControlClient
import app.arshfa.scanner.protocol.ProtocolConstants
import app.arshfa.scanner.protocol.SessionMode
import app.arshfa.scanner.protocol.TrustedScannerStatus
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withTimeout
import okhttp3.OkHttpClient
import org.junit.Assert.assertEquals
import org.junit.Test

class WsControlClientTest {
    @Test
    fun handlesApprovedStatusModeSwitchAndHeartbeatAck() {
        val client = WsControlClient(OkHttpClient())

        client.handleRawMessage(
            """{"type":"registration_result","status":"approved","scanner_id":"7c9e6679-7425-40de-944b-e07fc1f90ae7","session_mode":"individual","station_name":"مكتب الإدارة العامة","reason":null}"""
        )
        assertEquals(TrustedScannerStatus.APPROVED, client.state.value.trustedStatus)
        assertEquals(SessionMode.INDIVIDUAL, client.state.value.sessionMode)
        assertEquals("مكتب الإدارة العامة", client.state.value.stationName)

        client.handleRawMessage(
            """{"type":"status_update","status":"approved","session_mode":"shared","reason":null}"""
        )
        assertEquals(SessionMode.SHARED, client.state.value.sessionMode)

        client.handleRawMessage("""{"type":"heartbeat_ack","ts":1766333210000}""")
        assertEquals(1766333210000L, client.state.value.lastHeartbeatAckMs)
    }

    @Test
    fun kickedAndRejectedAndCapacityFullStopAsRevoked() {
        val kickedClient = WsControlClient(OkHttpClient())
        kickedClient.handleRawMessage(
            """{"type":"status_update","status":"kicked","session_mode":"individual","reason":"kicked_by_operator"}"""
        )
        assertEquals(WsConnectionState.REVOKED, kickedClient.state.value.connectionState)
        assertEquals(TrustedScannerStatus.KICKED, kickedClient.state.value.trustedStatus)

        val rejectedClient = WsControlClient(OkHttpClient())
        rejectedClient.handleClosed(ProtocolConstants.WS_CLOSE_INVALID_PAIRING_TOKEN, "invalid_pairing_token")
        assertEquals(WsConnectionState.REVOKED, rejectedClient.state.value.connectionState)
        assertEquals(TrustedScannerStatus.REJECTED, rejectedClient.state.value.trustedStatus)

        val fullClient = WsControlClient(OkHttpClient())
        fullClient.handleClosed(ProtocolConstants.WS_CLOSE_CAPACITY_FULL, "max_approved_scanners_reached")
        assertEquals(WsConnectionState.REVOKED, fullClient.state.value.connectionState)
        assertEquals(TrustedScannerStatus.CAPACITY_FULL, fullClient.state.value.trustedStatus)
    }

    @Test
    fun emitsRemoteCaptureEvent() = runTest {
        val client = WsControlClient(OkHttpClient())
        val deferred = async(start = CoroutineStart.UNDISPATCHED) {
            withTimeout(2_000) { client.remoteCaptureEvents.first() }
        }
        client.handleRawMessage(
            """{"type":"remote_capture","request_id":"a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d","session_id":"shared"}"""
        )
        val event = deferred.await()
        assertEquals("a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d", event.requestId)
        assertEquals("shared", event.sessionId)
    }
}
