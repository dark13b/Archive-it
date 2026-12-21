package app.arshfa.scanner.data

import app.arshfa.scanner.protocol.ArshfaJson
import app.arshfa.scanner.protocol.PageUploadAck
import app.arshfa.scanner.protocol.PageUploadErrorResponse
import app.arshfa.scanner.protocol.ProtocolConstants
import app.arshfa.scanner.protocol.SessionMode
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.asRequestBody
import java.io.IOException
import java.util.Locale
import kotlin.math.min

sealed interface UploadOutcome {
    data class Acked(val ack: PageUploadAck) : UploadOutcome
    data class RetryableFailure(val reason: String) : UploadOutcome
    data class AuthRejected(val code: Int, val reason: String) : UploadOutcome
}

data class UploadAuthContext(
    val endpoint: ActiveEndpoint,
    val scannerId: String,
    val pairingToken: String,
    val sessionMode: SessionMode?
)

/**
 * Reliable HTTP binary Page upload engine with explicit ACK verification and exponential backoff.
 * Never deletes a staged file until the Station confirms `200 OK` + `ack == true` + matching `page_id`.
 */
class UploadEngine(
    private val client: OkHttpClient,
    private val queueStore: PageQueueStore
) {
    private val drainMutex = Mutex()

    fun computeBackoffMs(attempts: Int): Long {
        val exp = (attempts - 1).coerceIn(0, 5)
        return min(BASE_BACKOFF_MS shl exp, MAX_BACKOFF_MS)
    }

    suspend fun uploadSingle(
        page: QueuedPage,
        auth: UploadAuthContext
    ): UploadOutcome = withContext(Dispatchers.IO) {
        val file = queueStore.getFile(page)
        if (!file.exists()) {
            return@withContext UploadOutcome.RetryableFailure("Staged page file missing on disk")
        }

        val mediaType = page.mimeType.toMediaType()
        val requestBuilder = Request.Builder()
            .url("${auth.endpoint.httpBaseUrl}${ProtocolConstants.PATH_PAGES}")
            .header(ProtocolConstants.HEADER_SCANNER_ID, auth.scannerId.lowercase(Locale.ROOT))
            .header(ProtocolConstants.HEADER_PAIRING_TOKEN, auth.pairingToken)
            .header(ProtocolConstants.HEADER_PAGE_ID, page.pageId.lowercase(Locale.ROOT))
            .header(ProtocolConstants.HEADER_ROTATION, page.rotation.toString())
            .header(ProtocolConstants.HEADER_TRANSPORT, auth.endpoint.transport.name.lowercase(Locale.ROOT))
            .post(file.asRequestBody(mediaType))

        auth.sessionMode?.let { mode ->
            requestBuilder.header(
                ProtocolConstants.HEADER_SESSION_MODE,
                mode.name.lowercase(Locale.ROOT)
            )
        }

        try {
            client.newCall(requestBuilder.build()).execute().use { response ->
                val body = response.body?.string().orEmpty()
                when {
                    response.code == 401 || response.code == 403 -> {
                        val parsedErr = try {
                            ArshfaJson.decodeFromString(PageUploadErrorResponse.serializer(), body)
                        } catch (_: Exception) {
                            null
                        }
                        UploadOutcome.AuthRejected(
                            code = response.code,
                            reason = parsedErr?.error ?: body.ifBlank { "HTTP ${response.code}" }
                        )
                    }

                    !response.isSuccessful -> {
                        UploadOutcome.RetryableFailure("HTTP ${response.code}")
                    }

                    else -> {
                        val ack = try {
                            ArshfaJson.decodeFromString(PageUploadAck.serializer(), body)
                        } catch (e: Exception) {
                            return@withContext UploadOutcome.RetryableFailure(
                                "Invalid ACK JSON: ${e.message}"
                            )
                        }
                        if (!ack.ack) {
                            UploadOutcome.RetryableFailure("Station returned ack=false")
                        } else if (ack.sequence < 1) {
                            UploadOutcome.RetryableFailure("Invalid sequence: ${ack.sequence}")
                        } else if (ack.pageId.lowercase(Locale.ROOT) != page.pageId.lowercase(Locale.ROOT)) {
                            UploadOutcome.RetryableFailure(
                                "ACK page_id mismatch: expected ${page.pageId}, got ${ack.pageId}"
                            )
                        } else {
                            UploadOutcome.Acked(ack)
                        }
                    }
                }
            }
        } catch (e: IOException) {
            UploadOutcome.RetryableFailure(e.message ?: "Network error")
        }
    }

    /**
     * Drains all currently due queued Pages against the given reachable endpoint.
     * Serialized via `drainMutex` so concurrent triggers never double-upload the same Page.
     * Stops immediately if auth is rejected (e.g. kicked/revoked).
     */
    suspend fun drainPending(
        auth: UploadAuthContext,
        nowMs: Long = System.currentTimeMillis()
    ): DrainResult {
        if (!drainMutex.tryLock()) {
            return DrainResult(uploadedCount = 0, authRejected = false)
        }
        try {
            var uploaded = 0
            var authRejected = false

            while (true) {
                val next = queueStore.claimNextUploadable(nowMs) ?: break
                when (val outcome = uploadSingle(next, auth)) {
                    is UploadOutcome.Acked -> {
                        queueStore.markAcked(
                            pageId = next.pageId,
                            sequence = outcome.ack.sequence,
                            sessionId = outcome.ack.sessionId,
                            duplicate = outcome.ack.duplicate
                        )
                        uploaded++
                    }

                    is UploadOutcome.AuthRejected -> {
                        queueStore.markAuthRejected(next.pageId, outcome.reason)
                        authRejected = true
                        break
                    }

                    is UploadOutcome.RetryableFailure -> {
                        queueStore.markRetryScheduled(
                            pageId = next.pageId,
                            backoffMs = computeBackoffMs(next.attempts),
                            error = outcome.reason
                        )
                        break
                    }
                }
            }

            return DrainResult(uploadedCount = uploaded, authRejected = authRejected)
        } finally {
            drainMutex.unlock()
        }
    }

    data class DrainResult(
        val uploadedCount: Int,
        val authRejected: Boolean
    )

    companion object {
        const val BASE_BACKOFF_MS = 500L
        const val MAX_BACKOFF_MS = 15_000L
    }
}
