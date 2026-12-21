package app.arshfa.scanner.data

import app.arshfa.scanner.protocol.ArshfaJson
import app.arshfa.scanner.protocol.HealthResponse
import app.arshfa.scanner.protocol.ProtocolConstants
import app.arshfa.scanner.protocol.QrPairingPayload
import app.arshfa.scanner.protocol.TransportKind
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.TimeUnit

data class ActiveEndpoint(
    val host: String,
    val port: Int,
    val transport: TransportKind,
    val health: HealthResponse
) {
    val httpBaseUrl: String get() = "http://$host:$port"
    val wsUrl: String get() = "ws://$host:$port${ProtocolConstants.PATH_WS}"
}

/**
 * Probes USB ADB loopback (`127.0.0.1:<port>`) first, then falls back to paired Wi-Fi LAN host.
 * Seamless mid-session switchover preserves all queued pages in PageQueueStore.
 */
class EndpointSelector(
    baseClient: OkHttpClient
) {
    private val probeClient: OkHttpClient = baseClient.newBuilder()
        .connectTimeout(1500, TimeUnit.MILLISECONDS)
        .readTimeout(1500, TimeUnit.MILLISECONDS)
        .callTimeout(2000, TimeUnit.MILLISECONDS)
        .build()

    suspend fun probeHealth(host: String, port: Int): HealthResponse? = withContext(Dispatchers.IO) {
        val url = "http://$host:$port${ProtocolConstants.PATH_HEALTH}"
        val request = Request.Builder().url(url).get().build()
        try {
            probeClient.newCall(request).execute().use { response ->
                if (!response.isSuccessful) return@withContext null
                val body = response.body?.string().orEmpty()
                if (body.isBlank()) return@withContext null
                val health = ArshfaJson.decodeFromString(HealthResponse.serializer(), body)
                if (health.ok && health.protocolVersion == ProtocolConstants.PROTOCOL_VERSION) {
                    health
                } else {
                    null
                }
            }
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Resolves the best reachable endpoint for a paired Station:
     * 1. USB ADB loopback `127.0.0.1:<port>` (preferred when USB cable + `adb reverse` is active)
     * 2. Paired Wi-Fi LAN `<host>:<port>`
     */
    suspend fun selectBestEndpoint(
        pairedStation: QrPairingPayload?,
        usbPort: Int = pairedStation?.port ?: ProtocolConstants.DEFAULT_PORT
    ): ActiveEndpoint? {
        val usbHealth = probeHealth(ProtocolConstants.USB_LOOPBACK_HOST, usbPort)
        if (usbHealth != null) {
            return ActiveEndpoint(
                host = ProtocolConstants.USB_LOOPBACK_HOST,
                port = usbPort,
                transport = TransportKind.USB,
                health = usbHealth
            )
        }

        if (pairedStation != null && pairedStation.host != ProtocolConstants.USB_LOOPBACK_HOST) {
            val wifiHealth = probeHealth(pairedStation.host, pairedStation.port)
            if (wifiHealth != null) {
                return ActiveEndpoint(
                    host = pairedStation.host,
                    port = pairedStation.port,
                    transport = TransportKind.WIFI,
                    health = wifiHealth
                )
            }
        }

        return null
    }
}
