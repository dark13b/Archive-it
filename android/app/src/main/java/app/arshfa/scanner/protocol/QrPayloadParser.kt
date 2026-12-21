package app.arshfa.scanner.protocol

sealed interface QrParseResult {
    data class Success(val payload: QrPairingPayload) : QrParseResult
    data class Error(val reason: QrParseError) : QrParseResult
}

enum class QrParseError {
    EMPTY,
    INVALID_JSON,
    UNSUPPORTED_VERSION,
    INVALID_HOST,
    INVALID_PORT,
    MISSING_TOKEN
}

/**
 * Strict validator for QR Pairing Payload v1 (protocol/spec.md section 3).
 */
object QrPayloadParser {
    private val TOKEN_REGEX = Regex("^[A-Za-z0-9_-]{16,128}$")

    fun parse(raw: String): QrParseResult {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return QrParseResult.Error(QrParseError.EMPTY)

        val payload = try {
            ArshfaStrictJson.decodeFromString(QrPairingPayload.serializer(), trimmed)
        } catch (_: Exception) {
            return QrParseResult.Error(QrParseError.INVALID_JSON)
        }

        if (payload.v != ProtocolConstants.PROTOCOL_VERSION) {
            return QrParseResult.Error(QrParseError.UNSUPPORTED_VERSION)
        }

        val cleanHost = payload.host.trim()
        if (cleanHost.isEmpty() || cleanHost.any {
                it.isWhitespace() || it == '/' || it == ':' || it == '?' || it == '#'
            }
        ) {
            return QrParseResult.Error(QrParseError.INVALID_HOST)
        }

        if (payload.port !in 1024..65535) {
            return QrParseResult.Error(QrParseError.INVALID_PORT)
        }

        val cleanToken = payload.pairingToken.trim()
        if (!TOKEN_REGEX.matches(cleanToken)) {
            return QrParseResult.Error(QrParseError.MISSING_TOKEN)
        }

        val cleanStationName = payload.stationName.trim()
        if (cleanStationName.isEmpty() || cleanStationName.length > 80) {
            return QrParseResult.Error(QrParseError.INVALID_JSON)
        }

        return QrParseResult.Success(
            payload.copy(
                host = cleanHost,
                pairingToken = cleanToken,
                stationName = cleanStationName
            )
        )
    }
}
