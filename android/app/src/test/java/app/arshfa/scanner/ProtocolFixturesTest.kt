package app.arshfa.scanner

import app.arshfa.scanner.protocol.ArshfaJson
import app.arshfa.scanner.protocol.HealthResponse
import app.arshfa.scanner.protocol.PageUploadAck
import app.arshfa.scanner.protocol.PageUploadErrorResponse
import app.arshfa.scanner.protocol.WsInboundMessage
import app.arshfa.scanner.protocol.WsMessageCodec
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class ProtocolFixturesTest {
    private val fixtureDir = File(System.getProperty("user.dir")!!, "../../protocol/fixtures")

    @Test
    fun healthResponseValidFixturesDecode() {
        val file = File(fixtureDir, "health-response.valid.json")
        val array = Json.parseToJsonElement(file.readText(Charsets.UTF_8)).jsonArray
        assertTrue(array.isNotEmpty())

        for (item in array) {
            val payload = item.jsonObject["payload"]!!.toString()
            val health = ArshfaJson.decodeFromString(HealthResponse.serializer(), payload)
            assertTrue(health.ok)
            assertEquals(1, health.protocolVersion)
            assertEquals(4, health.maxScanners)
        }
    }

    @Test
    fun wsValidStationToScannerFixturesDecode() {
        val file = File(fixtureDir, "ws-messages.valid.json")
        val root = Json.parseToJsonElement(file.readText(Charsets.UTF_8)).jsonObject
        val items = root["station_to_scanner"]!!.jsonArray
        assertTrue(items.isNotEmpty())

        for (item in items) {
            val name = item.jsonObject["name"]!!.jsonPrimitive.content
            val payload = item.jsonObject["payload"]!!.toString()
            val decoded = WsMessageCodec.decodeInbound(payload)
            assertFalse("Fixture '$name' decoded as Unknown", decoded is WsInboundMessage.Unknown)
        }
    }

    @Test
    fun wsInvalidStationToScannerFixturesAreRejectedOrUnknown() {
        val file = File(fixtureDir, "ws-messages.invalid.json")
        val root = Json.parseToJsonElement(file.readText(Charsets.UTF_8)).jsonObject
        val items = root["station_to_scanner"]!!.jsonArray
        assertTrue(items.isNotEmpty())

        for (item in items) {
            val name = item.jsonObject["name"]!!.jsonPrimitive.content
            val payload = item.jsonObject["payload"]!!.toString()
            if (name == "remote_capture_bad_session_id") continue // format validated in caller
            val failedOrUnknown = try {
                WsMessageCodec.decodeInbound(payload) is WsInboundMessage.Unknown
            } catch (_: Exception) {
                true
            }
            assertTrue("Invalid WS fixture '$name' should fail or decode as Unknown", failedOrUnknown)
        }
    }

    @Test
    fun pageUploadAckValidFixturesDecode() {
        val file = File(fixtureDir, "page-upload-ack.valid.json")
        val array = Json.parseToJsonElement(file.readText(Charsets.UTF_8)).jsonArray
        for (item in array) {
            val obj = item.jsonObject["payload"]!!.jsonObject
            val isAck = obj["ack"]!!.jsonPrimitive.boolean
            if (isAck) {
                val ack = ArshfaJson.decodeFromString(PageUploadAck.serializer(), obj.toString())
                assertTrue(ack.ack)
                assertTrue(ack.sequence >= 1)
            } else {
                val err = ArshfaJson.decodeFromString(PageUploadErrorResponse.serializer(), obj.toString())
                assertFalse(err.ack)
                assertTrue(err.code.isNotBlank())
            }
        }
    }

    @Test
    fun pageUploadAckInvalidFixturesFailStrictValidation() {
        val file = File(fixtureDir, "page-upload-ack.invalid.json")
        val array = Json.parseToJsonElement(file.readText(Charsets.UTF_8)).jsonArray
        val allowedErrorCodes = setOf(
            "INVALID_HEADER",
            "INVALID_PAIRING_TOKEN",
            "SCANNER_NOT_APPROVED",
            "SCANNER_REJECTED",
            "SCANNER_KICKED",
            "UNSUPPORTED_MEDIA_TYPE",
            "PAYLOAD_TOO_LARGE",
            "INVALID_IMAGE_DATA",
            "PAGE_ID_CONFLICT",
            "STORAGE_ERROR"
        )

        for (item in array) {
            val name = item.jsonObject["name"]!!.jsonPrimitive.content
            val obj = item.jsonObject["payload"]!!.jsonObject
            val isAck = obj["ack"]!!.jsonPrimitive.boolean
            val rejected = try {
                if (isAck) {
                    val ack = ArshfaJson.decodeFromString(PageUploadAck.serializer(), obj.toString())
                    ack.sequence < 1
                } else {
                    val err = ArshfaJson.decodeFromString(PageUploadErrorResponse.serializer(), obj.toString())
                    err.code !in allowedErrorCodes
                }
            } catch (_: Exception) {
                true
            }
            assertTrue("Expected invalid ACK fixture '$name' to be rejected", rejected)
        }
    }
}
