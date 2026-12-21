package app.arshfa.scanner.data

import app.arshfa.scanner.protocol.ArshfaJson
import app.arshfa.scanner.protocol.ProtocolConstants
import app.arshfa.scanner.protocol.SessionMode
import app.arshfa.scanner.protocol.TransportKind
import app.arshfa.scanner.protocol.TrustedScannerStatus
import app.arshfa.scanner.protocol.WsHeartbeatMessage
import app.arshfa.scanner.protocol.WsInboundMessage
import app.arshfa.scanner.protocol.WsMessageCodec
import app.arshfa.scanner.protocol.WsRegisterMessage
import app.arshfa.scanner.protocol.WsRemoteCaptureAckMessage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.Locale
import kotlin.math.min

enum class WsConnectionState {
    DISCONNECTED,
    CONNECTING,
    CONNECTED,
    REVOKED
}

data class RemoteCaptureRequest(
    val requestId: String,
    val sessionId: String?
)

data class WsSessionState(
    val connectionState: WsConnectionState = WsConnectionState.DISCONNECTED,
    val trustedStatus: TrustedScannerStatus? = null,
    val sessionMode: SessionMode = SessionMode.INDIVIDUAL,
    val stationName: String? = null,
    val transport: TransportKind? = null,
    val lastReason: String? = null,
    val lastHeartbeatAckMs: Long = 0L
)

/**
 * WebSocket control channel client for `/ws`.
 * - Sends `register` on open and `heartbeat` every 15s.
 * - Handles `registration_result`, `status_update`, `remote_capture`, `heartbeat_ack`.
 * - Auto-reconnects with exponential backoff on transient failures.
 * - Stops auto-retry immediately when status is `kicked` or `rejected`.
 */
class WsControlClient(
    private val client: OkHttpClient,
    private val heartbeatIntervalMs: Long = ProtocolConstants.HEARTBEAT_INTERVAL_MS,
    private val baseReconnectDelayMs: Long = 1_000L,
    private val maxReconnectDelayMs: Long = 15_000L
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private val _state = MutableStateFlow(WsSessionState())
    val state: StateFlow<WsSessionState> = _state.asStateFlow()

    private val _remoteCaptureEvents = MutableSharedFlow<RemoteCaptureRequest>(extraBufferCapacity = 8)
    val remoteCaptureEvents: SharedFlow<RemoteCaptureRequest> = _remoteCaptureEvents.asSharedFlow()

    private val _reconnectedEvents = MutableSharedFlow<ActiveEndpoint>(extraBufferCapacity = 8)
    val reconnectedEvents: SharedFlow<ActiveEndpoint> = _reconnectedEvents.asSharedFlow()

    private var activeSocket: WebSocket? = null
    private var heartbeatJob: Job? = null
    private var reconnectJob: Job? = null

    private var currentEndpoint: ActiveEndpoint? = null
    private var currentScannerId: String = ""
    private var currentScannerName: String = ""
    private var currentPairingToken: String = ""

    private var manualDisconnect = false
    private var revoked = false
    private var reconnectAttempts = 0
    private var socketGeneration = 0

    @Synchronized
    fun connect(
        endpoint: ActiveEndpoint,
        scannerId: String,
        scannerName: String,
        pairingToken: String
    ) {
        manualDisconnect = false
        revoked = false
        reconnectAttempts = 0
        currentEndpoint = endpoint
        currentScannerId = scannerId
        currentScannerName = scannerName
        currentPairingToken = pairingToken

        reconnectJob?.cancel()
        openSocketLocked(endpoint)
    }

    @Synchronized
    fun disconnect() {
        manualDisconnect = true
        heartbeatJob?.cancel()
        reconnectJob?.cancel()
        socketGeneration++
        activeSocket?.close(1000, "Client disconnect")
        activeSocket = null
        _state.value = WsSessionState(connectionState = WsConnectionState.DISCONNECTED)
    }

    fun sendRemoteCaptureAck(requestId: String, status: String = "accepted"): Boolean {
        val msg = WsRemoteCaptureAckMessage(requestId = requestId, status = status)
        val json = ArshfaJson.encodeToString(WsRemoteCaptureAckMessage.serializer(), msg)
        return activeSocket?.send(json) ?: false
    }

    @Synchronized
    private fun openSocketLocked(endpoint: ActiveEndpoint) {
        heartbeatJob?.cancel()
        activeSocket?.cancel()
        val generation = ++socketGeneration

        _state.value = _state.value.copy(
            connectionState = WsConnectionState.CONNECTING,
            transport = endpoint.transport
        )

        val request = Request.Builder().url(endpoint.wsUrl).build()
        activeSocket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                if (generation != socketGeneration) {
                    webSocket.close(1000, "Superseded")
                    return
                }
                reconnectAttempts = 0
                val register = WsRegisterMessage(
                    scannerId = currentScannerId.lowercase(Locale.ROOT),
                    scannerName = currentScannerName.trim().ifEmpty { "Archive it Scanner" }.take(64),
                    pairingToken = currentPairingToken,
                    transport = endpoint.transport
                )
                val payload = ArshfaJson.encodeToString(WsRegisterMessage.serializer(), register)
                webSocket.send(payload)

                _state.value = _state.value.copy(
                    connectionState = WsConnectionState.CONNECTED,
                    transport = endpoint.transport
                )
                startHeartbeat(webSocket, generation)
                scope.launch { _reconnectedEvents.emit(endpoint) }
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                if (generation != socketGeneration) return
                handleRawMessage(text)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                if (generation != socketGeneration) return
                handleClosed(code, reason)
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                if (generation != socketGeneration) return
                handleDisconnect(t.message ?: "Connection lost")
            }
        })
    }

    internal fun handleRawMessage(rawText: String) {
        val decoded = try {
            WsMessageCodec.decodeInbound(rawText)
        } catch (_: Exception) {
            return
        }

        when (decoded) {
            is WsInboundMessage.RegistrationResult -> {
                when (decoded.status) {
                    TrustedScannerStatus.REJECTED,
                    TrustedScannerStatus.KICKED,
                    TrustedScannerStatus.CAPACITY_FULL -> stopForTerminalStatus(decoded.status, decoded.reason)
                    else -> _state.value = _state.value.copy(
                        connectionState = WsConnectionState.CONNECTED,
                        trustedStatus = decoded.status,
                        sessionMode = decoded.sessionMode ?: _state.value.sessionMode,
                        stationName = decoded.stationName ?: _state.value.stationName,
                        lastReason = decoded.reason
                    )
                }
            }

            is WsInboundMessage.StatusUpdate -> {
                when (decoded.status) {
                    TrustedScannerStatus.REJECTED,
                    TrustedScannerStatus.KICKED,
                    TrustedScannerStatus.CAPACITY_FULL -> stopForTerminalStatus(decoded.status, decoded.reason)
                    else -> _state.value = _state.value.copy(
                        trustedStatus = decoded.status,
                        sessionMode = decoded.sessionMode ?: _state.value.sessionMode,
                        lastReason = decoded.reason
                    )
                }
            }

            is WsInboundMessage.RemoteCapture -> {
                if (decoded.requestId.isNotBlank()) {
                    sendRemoteCaptureAck(decoded.requestId, "accepted")
                    _remoteCaptureEvents.tryEmit(
                        RemoteCaptureRequest(
                            requestId = decoded.requestId,
                            sessionId = decoded.sessionId
                        )
                    )
                }
            }

            is WsInboundMessage.HeartbeatAck -> {
                _state.value = _state.value.copy(lastHeartbeatAckMs = decoded.ts)
            }

            is WsInboundMessage.ErrorMessage -> {
                val code = decoded.code?.lowercase(Locale.ROOT).orEmpty()
                if (code == "kicked" || code == "scanner_kicked" || code == "rejected" || code == "invalid_pairing_token" || code == "unauthorized") {
                    stopForTerminalStatus(
                        if (code.contains("kicked")) TrustedScannerStatus.KICKED else TrustedScannerStatus.REJECTED,
                        decoded.message
                    )
                } else {
                    _state.value = _state.value.copy(lastReason = decoded.message ?: decoded.code)
                }
            }

            is WsInboundMessage.Unknown -> Unit
        }
    }

    @Synchronized
    private fun stopForTerminalStatus(status: TrustedScannerStatus, reason: String?) {
        revoked = true
        heartbeatJob?.cancel()
        reconnectJob?.cancel()
        socketGeneration++
        activeSocket?.close(ProtocolConstants.WS_CLOSE_NORMAL, status.name.lowercase(Locale.ROOT))
        activeSocket = null
        _state.value = _state.value.copy(
            connectionState = WsConnectionState.REVOKED,
            trustedStatus = status,
            lastReason = reason
        )
    }

    @Synchronized
    internal fun handleClosed(code: Int, reason: String) {
        when (code) {
            ProtocolConstants.WS_CLOSE_INVALID_PAIRING_TOKEN,
            ProtocolConstants.WS_CLOSE_SCANNER_REJECTED -> {
                stopForTerminalStatus(TrustedScannerStatus.REJECTED, reason)
            }
            ProtocolConstants.WS_CLOSE_SCANNER_KICKED -> {
                stopForTerminalStatus(TrustedScannerStatus.KICKED, reason)
            }
            ProtocolConstants.WS_CLOSE_CAPACITY_FULL -> {
                stopForTerminalStatus(TrustedScannerStatus.CAPACITY_FULL, reason)
            }
            ProtocolConstants.WS_CLOSE_PROTOCOL_ERROR -> {
                heartbeatJob?.cancel()
                reconnectJob?.cancel()
                revoked = true
                activeSocket = null
                _state.value = _state.value.copy(
                    connectionState = WsConnectionState.DISCONNECTED,
                    lastReason = reason
                )
            }
            ProtocolConstants.WS_CLOSE_NORMAL -> {
                if (reason == "replaced_by_new_connection") {
                    heartbeatJob?.cancel()
                    activeSocket = null
                    return
                }
                handleDisconnect(reason)
            }
            else -> handleDisconnect(reason)
        }
    }

    @Synchronized
    private fun handleDisconnect(reason: String) {
        heartbeatJob?.cancel()
        activeSocket = null
        if (manualDisconnect || revoked) return

        _state.value = _state.value.copy(
            connectionState = WsConnectionState.DISCONNECTED,
            lastReason = reason
        )
        scheduleReconnectLocked()
    }

    private fun startHeartbeat(webSocket: WebSocket, generation: Int) {
        heartbeatJob?.cancel()
        heartbeatJob = scope.launch {
            while (generation == socketGeneration && !manualDisconnect && !revoked) {
                delay(heartbeatIntervalMs)
                if (generation != socketGeneration) break
                val msg = WsHeartbeatMessage(ts = System.currentTimeMillis())
                val json = ArshfaJson.encodeToString(WsHeartbeatMessage.serializer(), msg)
                webSocket.send(json)
            }
        }
    }

    @Synchronized
    private fun scheduleReconnectLocked() {
        val endpoint = currentEndpoint ?: return
        reconnectJob?.cancel()
        val exp = reconnectAttempts.coerceIn(0, 4)
        val delayMs = min(baseReconnectDelayMs shl exp, maxReconnectDelayMs)
        reconnectAttempts++
        reconnectJob = scope.launch {
            delay(delayMs)
            synchronized(this@WsControlClient) {
                if (!manualDisconnect && !revoked && currentEndpoint != null) {
                    openSocketLocked(endpoint)
                }
            }
        }
    }
}
