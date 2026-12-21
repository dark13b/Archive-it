package app.arshfa.scanner.data

import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import app.arshfa.scanner.protocol.ProtocolConstants
import app.arshfa.scanner.protocol.QrPairingPayload
import java.util.Locale
import java.util.UUID

enum class AppLanguage(
    val code: String,
    val nativeName: String,
    val shortBadge: String,
    val isRtl: Boolean
) {
    AR("ar", "العربية", "عربي", true),
    EN("en", "English", "EN", false),
    TR("tr", "Türkçe", "TR", false),
    HI("hi", "हिन्दी", "HI", false),
    ZH("zh", "中文", "中文", false),
    DE("de", "Deutsch", "DE", false),
    ES("es", "Español", "ES", false),
    FR("fr", "Français", "FR", false);

    companion object {
        fun fromCode(code: String?): AppLanguage =
            entries.firstOrNull { it.code.equals(code, ignoreCase = true) } ?: AR
    }
}

class ScannerPreferences(context: Context) {
    private val prefs: SharedPreferences =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    val scannerId: String
        get() {
            val existing = prefs.getString(KEY_SCANNER_ID, null)
            if (!existing.isNullOrBlank()) return existing
            val generated = UUID.randomUUID().toString().lowercase(Locale.ROOT)
            prefs.edit().putString(KEY_SCANNER_ID, generated).apply()
            return generated
        }

    var operatorName: String
        get() = prefs.getString(KEY_OPERATOR_NAME, null)?.takeIf { it.isNotBlank() }
            ?: defaultDeviceName()
        set(value) {
            prefs.edit().putString(KEY_OPERATOR_NAME, value.trim()).apply()
        }

    var language: AppLanguage
        get() = AppLanguage.fromCode(prefs.getString(KEY_LANGUAGE, AppLanguage.AR.code))
        set(value) {
            prefs.edit().putString(KEY_LANGUAGE, value.code).apply()
        }

    fun getPairedStation(): QrPairingPayload? {
        val host = prefs.getString(KEY_HOST, null)?.takeIf { it.isNotBlank() } ?: return null
        val token = prefs.getString(KEY_TOKEN, null)?.takeIf { it.isNotBlank() } ?: return null
        val port = prefs.getInt(KEY_PORT, ProtocolConstants.DEFAULT_PORT)
        val stationName = prefs.getString(KEY_STATION_NAME, "").orEmpty()
        return QrPairingPayload(
            v = ProtocolConstants.PROTOCOL_VERSION,
            host = host,
            port = port,
            pairingToken = token,
            stationName = stationName
        )
    }

    fun savePairedStation(payload: QrPairingPayload) {
        prefs.edit()
            .putString(KEY_HOST, payload.host)
            .putInt(KEY_PORT, payload.port)
            .putString(KEY_TOKEN, payload.pairingToken)
            .putString(KEY_STATION_NAME, payload.stationName)
            .apply()
    }

    fun clearPairing() {
        prefs.edit()
            .remove(KEY_HOST)
            .remove(KEY_PORT)
            .remove(KEY_TOKEN)
            .remove(KEY_STATION_NAME)
            .apply()
    }

    private fun defaultDeviceName(): String {
        val model = Build.MODEL?.trim().orEmpty()
        return if (model.isNotEmpty()) model else "Archive it Scanner"
    }

    companion object {
        private const val PREFS_NAME = "archive_it_scanner_prefs"
        private const val KEY_SCANNER_ID = "scanner_id"
        private const val KEY_OPERATOR_NAME = "operator_name"
        private const val KEY_LANGUAGE = "language"
        private const val KEY_HOST = "paired_host"
        private const val KEY_PORT = "paired_port"
        private const val KEY_TOKEN = "paired_token"
        private const val KEY_STATION_NAME = "paired_station_name"
    }
}
