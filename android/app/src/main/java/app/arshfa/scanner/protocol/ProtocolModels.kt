package app.arshfa.scanner.protocol

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

val ArshfaJson: Json = Json {
    ignoreUnknownKeys = true
    encodeDefaults = true
    explicitNulls = false
}

val ArshfaStrictJson: Json = Json {
    ignoreUnknownKeys = false
    encodeDefaults = true
    explicitNulls = false
}

object ProtocolConstants {
    const val PROTOCOL_VERSION = 1
    const val DEFAULT_PORT = 47821
    const val USB_LOOPBACK_HOST = "127.0.0.1"

    const val PATH_HEALTH = "/api/v1/health"
    const val PATH_PAGES = "/api/v1/pages"
    const val PATH_WS = "/ws"

    const val HEADER_SCANNER_ID = "X-Scanner-Id"
    const val HEADER_PAIRING_TOKEN = "X-Pairing-Token"
    const val HEADER_PAGE_ID = "X-Page-Id"
    const val HEADER_SESSION_MODE = "X-Session-Mode"
    const val HEADER_ROTATION = "X-Rotation"
    const val HEADER_TRANSPORT = "X-Transport"

    // Custom WebSocket close codes from protocol/spec.md section 5.4
    const val WS_CLOSE_NORMAL = 1000
    const val WS_CLOSE_REGISTRATION_TIMEOUT = 4000
    const val WS_CLOSE_INVALID_PAIRING_TOKEN = 4001
    const val WS_CLOSE_SCANNER_REJECTED = 4002
    const val WS_CLOSE_SCANNER_KICKED = 4003
    const val WS_CLOSE_CAPACITY_FULL = 4004
    const val WS_CLOSE_PROTOCOL_ERROR = 4005

    const val HEARTBEAT_INTERVAL_MS = 10_000L
    const val MAX_UPLOAD_BYTES = 25L * 1024L * 1024L
}

@Serializable
enum class TransportKind {
    @SerialName("wifi")
    WIFI,

    @SerialName("usb")
    USB
}

@Serializable
enum class SessionMode {
    @SerialName("individual")
    INDIVIDUAL,

    @SerialName("shared")
    SHARED
}

@Serializable
enum class TrustedScannerStatus {
    @SerialName("pending")
    PENDING,

    @SerialName("approved")
    APPROVED,

    @SerialName("rejected")
    REJECTED,

    @SerialName("kicked")
    KICKED,

    @SerialName("capacity_full")
    CAPACITY_FULL;

    val isRevoked: Boolean
        get() = this == REJECTED || this == KICKED
}

/**
 * QR Pairing Payload emitted by the Windows Station.
 * Example: {"v":1,"host":"192.168.1.42","port":47821,"pairing_token":"...","station_name":"..."}
 */
@Serializable
data class QrPairingPayload(
    val v: Int,
    val host: String,
    val port: Int,
    @SerialName("pairing_token") val pairingToken: String,
    @SerialName("station_name") val stationName: String
)

/**
 * Response from GET /api/v1/health (protocol/spec.md section 4)
 */
@Serializable
data class HealthResponse(
    val ok: Boolean,
    @SerialName("protocol_version") val protocolVersion: Int,
    @SerialName("station_name") val stationName: String,
    val port: Int,
    @SerialName("session_mode") val sessionMode: SessionMode = SessionMode.INDIVIDUAL,
    @SerialName("approved_scanners") val approvedScanners: Int = 0,
    @SerialName("max_scanners") val maxScanners: Int = 4
)

/**
 * Success response from POST /api/v1/pages (HTTP 200 OK, protocol/spec.md section 6.2)
 */
@Serializable
data class PageUploadAck(
    val ack: Boolean,
    @SerialName("page_id") val pageId: String,
    @SerialName("session_id") val sessionId: String,
    val duplicate: Boolean,
    val sequence: Int,
    @SerialName("received_at") val receivedAt: String
)

/**
 * Error response from POST /api/v1/pages (non-2xx, protocol/spec.md section 6.3)
 */
@Serializable
data class PageUploadErrorResponse(
    val ack: Boolean,
    val code: String,
    val error: String
)

// --- WebSocket Messages: Scanner -> Station ---

@Serializable
data class WsRegisterMessage(
    val type: String = "register",
    @SerialName("scanner_id") val scannerId: String,
    @SerialName("scanner_name") val scannerName: String,
    @SerialName("pairing_token") val pairingToken: String,
    val transport: TransportKind
)

@Serializable
data class WsHeartbeatMessage(
    val type: String = "heartbeat",
    val ts: Long
)

@Serializable
data class WsRemoteCaptureAckMessage(
    val type: String = "remote_capture_ack",
    @SerialName("request_id") val requestId: String,
    val status: String,
    val reason: String? = null
)

// --- WebSocket Messages: Station -> Scanner ---

@Serializable
sealed interface WsInboundMessage {
    data class RegistrationResult(
        val status: TrustedScannerStatus,
        val scannerId: String,
        val sessionMode: SessionMode?,
        val stationName: String?,
        val reason: String?
    ) : WsInboundMessage

    data class StatusUpdate(
        val status: TrustedScannerStatus,
        val sessionMode: SessionMode?,
        val reason: String?
    ) : WsInboundMessage

    data class RemoteCapture(
        val requestId: String,
        val sessionId: String?
    ) : WsInboundMessage

    data class HeartbeatAck(
        val ts: Long
    ) : WsInboundMessage

    data class ErrorMessage(
        val code: String?,
        val message: String?
    ) : WsInboundMessage

    data class Unknown(
        val rawType: String
    ) : WsInboundMessage
}

@Serializable
internal data class RawWsEnvelope(
    val type: String,
    val status: TrustedScannerStatus? = null,
    @SerialName("scanner_id") val scannerId: String? = null,
    @SerialName("session_mode") val sessionMode: SessionMode? = null,
    @SerialName("station_name") val stationName: String? = null,
    val reason: String? = null,
    @SerialName("request_id") val requestId: String? = null,
    @SerialName("session_id") val sessionId: String? = null,
    val ts: Long? = null,
    val code: String? = null,
    val message: String? = null
)

object WsMessageCodec {
    fun decodeInbound(rawJson: String): WsInboundMessage {
        val env = ArshfaJson.decodeFromString(RawWsEnvelope.serializer(), rawJson)
        return when (env.type) {
            "registration_result" -> WsInboundMessage.RegistrationResult(
                status = env.status ?: TrustedScannerStatus.PENDING,
                scannerId = env.scannerId.orEmpty(),
                sessionMode = env.sessionMode,
                stationName = env.stationName,
                reason = env.reason
            )

            "status_update" -> WsInboundMessage.StatusUpdate(
                status = env.status ?: TrustedScannerStatus.PENDING,
                sessionMode = env.sessionMode,
                reason = env.reason
            )

            "remote_capture" -> WsInboundMessage.RemoteCapture(
                requestId = env.requestId.orEmpty(),
                sessionId = env.sessionId
            )

            "heartbeat_ack" -> WsInboundMessage.HeartbeatAck(
                ts = env.ts ?: 0L
            )

            "error" -> WsInboundMessage.ErrorMessage(
                code = env.code,
                message = env.message
            )

            else -> WsInboundMessage.Unknown(env.type)
        }
    }
}
