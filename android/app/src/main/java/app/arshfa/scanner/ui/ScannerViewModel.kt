package app.arshfa.scanner.ui

import android.app.Application
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import app.arshfa.scanner.ArshfaApp
import app.arshfa.scanner.data.ActiveEndpoint
import app.arshfa.scanner.data.AppLanguage
import app.arshfa.scanner.data.QueuedPage
import app.arshfa.scanner.data.RemoteCaptureRequest
import app.arshfa.scanner.data.UploadAuthContext
import app.arshfa.scanner.data.WsConnectionState
import app.arshfa.scanner.data.WsSessionState
import app.arshfa.scanner.protocol.ArshfaStrictJson
import app.arshfa.scanner.protocol.ProtocolConstants
import app.arshfa.scanner.protocol.QrPairingPayload
import app.arshfa.scanner.protocol.QrParseError
import app.arshfa.scanner.protocol.QrParseResult
import app.arshfa.scanner.protocol.QrPayloadParser
import app.arshfa.scanner.protocol.TrustedScannerStatus
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

enum class ScannerTab {
    PAIRING,
    QUEUE
}

data class ScannerUiState(
    val language: AppLanguage = AppLanguage.AR,
    val selectedTab: ScannerTab = ScannerTab.PAIRING,
    val scannerId: String = "",
    val operatorName: String = "",
    val pairedStation: QrPairingPayload? = null,
    val activeEndpoint: ActiveEndpoint? = null,
    val usbLoopbackDetected: Boolean = false,
    val wsState: WsSessionState = WsSessionState(),
    val pages: List<QueuedPage> = emptyList(),
    val qrError: QrParseError? = null,
    val scanError: String? = null,
    val remoteCaptureNotice: Boolean = false
)

class ScannerViewModel(application: Application) : AndroidViewModel(application) {
    private val app = application as ArshfaApp
    private val prefs = app.preferences
    private val queueStore = app.queueStore
    private val endpointSelector = app.endpointSelector
    private val uploadEngine = app.uploadEngine
    private val wsClient = app.wsControlClient

    private val _uiState = MutableStateFlow(
        ScannerUiState(
            language = prefs.language,
            selectedTab = if (prefs.getPairedStation() != null) ScannerTab.QUEUE else ScannerTab.PAIRING,
            scannerId = prefs.scannerId,
            operatorName = prefs.operatorName,
            pairedStation = prefs.getPairedStation(),
            pages = queueStore.snapshot()
        )
    )
    val uiState: StateFlow<ScannerUiState> = _uiState.asStateFlow()

    private val _triggerDocumentScan = MutableSharedFlow<RemoteCaptureRequest>(extraBufferCapacity = 4)
    val triggerDocumentScan: SharedFlow<RemoteCaptureRequest> = _triggerDocumentScan.asSharedFlow()

    init {
        viewModelScope.launch {
            queueStore.pages.collect { list ->
                _uiState.update { it.copy(pages = list) }
            }
        }
        viewModelScope.launch {
            var prevTrustedStatus: TrustedScannerStatus? = null
            wsClient.state.collect { ws ->
                val justApproved = prevTrustedStatus != TrustedScannerStatus.APPROVED &&
                    ws.trustedStatus == TrustedScannerStatus.APPROVED
                prevTrustedStatus = ws.trustedStatus
                _uiState.update { it.copy(wsState = ws) }
                if (justApproved) {
                    queueStore.releaseForImmediateRetry(includeAuthRejected = true)
                    flushQueueOnce()
                }
            }
        }
        viewModelScope.launch {
            wsClient.reconnectedEvents.collect { endpoint ->
                _uiState.update { it.copy(activeEndpoint = endpoint) }
                queueStore.releaseForImmediateRetry()
                flushQueueOnce()
            }
        }
        viewModelScope.launch {
            wsClient.remoteCaptureEvents.collect { request ->
                _uiState.update { it.copy(selectedTab = ScannerTab.QUEUE, remoteCaptureNotice = true) }
                _triggerDocumentScan.emit(request)
                launch {
                    delay(4_500)
                    _uiState.update { it.copy(remoteCaptureNotice = false) }
                }
            }
        }

        // Background USB/Wi-Fi probe + retry pump
        viewModelScope.launch {
            refreshEndpointAndConnect()
            while (isActive) {
                delay(4_000)
                if (_uiState.value.wsState.connectionState != WsConnectionState.REVOKED) {
                    probeAndMaybeSwitchEndpoint()
                }
                if (queueStore.pendingCount() > 0) {
                    flushQueueOnce()
                }
            }
        }
    }

    fun selectTab(tab: ScannerTab) {
        _uiState.update { it.copy(selectedTab = tab) }
    }

    fun selectLanguage(language: AppLanguage) {
        prefs.language = language
        _uiState.update { it.copy(language = language) }
    }

    fun updateOperatorName(name: String) {
        val clamped = name.take(64)
        prefs.operatorName = clamped
        _uiState.update { it.copy(operatorName = clamped) }
    }

    fun onQrPayloadScanned(rawPayload: String) {
        when (val result = QrPayloadParser.parse(rawPayload)) {
            is QrParseResult.Error -> {
                _uiState.update { it.copy(qrError = result.reason) }
            }
            is QrParseResult.Success -> {
                pairWith(result.payload)
            }
        }
    }

    fun pairManually(host: String, port: Int, token: String) {
        val candidate = QrPairingPayload(
            v = ProtocolConstants.PROTOCOL_VERSION,
            host = host.trim(),
            port = port,
            pairingToken = token.trim(),
            stationName = "Station"
        )
        val raw = ArshfaStrictJson.encodeToString(QrPairingPayload.serializer(), candidate)
        onQrPayloadScanned(raw)
    }

    private fun pairWith(payload: QrPairingPayload) {
        prefs.savePairedStation(payload)
        queueStore.releaseForImmediateRetry(includeAuthRejected = true)
        _uiState.update {
            it.copy(
                pairedStation = payload,
                qrError = null,
                selectedTab = ScannerTab.QUEUE
            )
        }
        viewModelScope.launch {
            refreshEndpointAndConnect()
        }
    }

    fun unpair() {
        wsClient.disconnect()
        prefs.clearPairing()
        _uiState.update {
            it.copy(
                pairedStation = null,
                activeEndpoint = null,
                qrError = null,
                selectedTab = ScannerTab.PAIRING
            )
        }
    }

    fun refreshEndpointAndConnect() {
        viewModelScope.launch {
            probeAndMaybeSwitchEndpoint(forceReconnect = true)
            flushQueueOnce()
        }
    }

    fun retryQueueNow() {
        queueStore.releaseForImmediateRetry(includeAuthRejected = true)
        viewModelScope.launch {
            probeAndMaybeSwitchEndpoint()
            flushQueueOnce()
        }
    }

    fun clearAckedHistory() {
        queueStore.clearAckedHistory()
    }

    fun setScanError(message: String?) {
        _uiState.update { it.copy(scanError = message) }
    }

    fun enqueueCapturedPages(uris: List<Uri>) {
        if (uris.isEmpty()) return
        _uiState.update { it.copy(scanError = null, selectedTab = ScannerTab.QUEUE) }
        viewModelScope.launch(Dispatchers.IO) {
            val resolver = app.contentResolver
            for (uri in uris) {
                val bytes = resolver.openInputStream(uri)?.use { it.readBytes() } ?: continue
                val mime = resolver.getType(uri) ?: "image/jpeg"
                queueStore.enqueueBytes(bytes = bytes, mimeType = mime, rotation = 0)
            }
            flushQueueOnce()
        }
    }

    private suspend fun probeAndMaybeSwitchEndpoint(forceReconnect: Boolean = false) {
        val paired = _uiState.value.pairedStation
        val port = paired?.port ?: ProtocolConstants.DEFAULT_PORT
        val usbHealth = endpointSelector.probeHealth(ProtocolConstants.USB_LOOPBACK_HOST, port)
        _uiState.update { it.copy(usbLoopbackDetected = usbHealth != null) }

        if (paired == null) return

        val best = endpointSelector.selectBestEndpoint(paired, port) ?: return
        val previous = _uiState.value.activeEndpoint
        val endpointChanged = previous == null ||
            previous.host != best.host ||
            previous.port != best.port ||
            previous.transport != best.transport

        _uiState.update { it.copy(activeEndpoint = best) }

        if (endpointChanged || forceReconnect) {
            if (_uiState.value.wsState.connectionState != WsConnectionState.REVOKED || forceReconnect) {
                wsClient.connect(
                    endpoint = best,
                    scannerId = prefs.scannerId,
                    scannerName = prefs.operatorName,
                    pairingToken = paired.pairingToken
                )
            }
        }
    }

    private suspend fun flushQueueOnce() = withContext(Dispatchers.IO) {
        val paired = _uiState.value.pairedStation ?: return@withContext
        if (_uiState.value.wsState.connectionState == WsConnectionState.REVOKED) return@withContext
        if (queueStore.pendingCount() == 0) return@withContext

        val endpoint = _uiState.value.activeEndpoint
            ?: endpointSelector.selectBestEndpoint(paired, paired.port)
            ?: return@withContext

        val auth = UploadAuthContext(
            endpoint = endpoint,
            scannerId = prefs.scannerId,
            pairingToken = paired.pairingToken,
            sessionMode = _uiState.value.wsState.sessionMode
        )
        uploadEngine.drainPending(auth)
    }

    override fun onCleared() {
        wsClient.disconnect()
        super.onCleared()
    }
}
