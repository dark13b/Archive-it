package app.arshfa.scanner

import app.arshfa.scanner.protocol.QrParseResult
import app.arshfa.scanner.protocol.QrPayloadParser
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class QrPayloadParserTest {
    private val fixtureDir = File(System.getProperty("user.dir")!!, "../../protocol/fixtures")

    @Test
    fun allValidQrFixturesParseSuccessfully() {
        val file = File(fixtureDir, "qr-pairing.valid.json")
        assertTrue("Expected fixture at ${file.absolutePath}", file.exists())
        val array = Json.parseToJsonElement(file.readText(Charsets.UTF_8)).jsonArray
        assertTrue(array.isNotEmpty())

        for (item in array) {
            val obj = item.jsonObject
            val name = obj["name"]!!.jsonPrimitive.content
            val payloadJson = obj["payload"]!!.toString()
            val result = QrPayloadParser.parse(payloadJson)
            assertTrue("Expected valid QR fixture '$name' to pass, got $result", result is QrParseResult.Success)
        }
    }

    @Test
    fun allInvalidQrFixturesAreRejected() {
        val file = File(fixtureDir, "qr-pairing.invalid.json")
        assertTrue("Expected fixture at ${file.absolutePath}", file.exists())
        val array = Json.parseToJsonElement(file.readText(Charsets.UTF_8)).jsonArray
        assertTrue(array.isNotEmpty())

        for (item in array) {
            val obj = item.jsonObject
            val name = obj["name"]!!.jsonPrimitive.content
            val payloadJson = obj["payload"]!!.toString()
            val result = QrPayloadParser.parse(payloadJson)
            assertTrue("Expected invalid QR fixture '$name' to fail, got $result", result is QrParseResult.Error)
        }
    }

    @Test
    fun emptyAndGarbageInputAreRejected() {
        assertTrue(QrPayloadParser.parse("") is QrParseResult.Error)
        assertTrue(QrPayloadParser.parse("   ") is QrParseResult.Error)
        assertTrue(QrPayloadParser.parse("not-json-at-all") is QrParseResult.Error)
    }

    @Test
    fun arabicStationNamePreservedExactly() {
        val raw = """{"v":1,"host":"192.168.1.42","port":47821,"pairing_token":"arshfa_tok_9f8a7b6c5d4e3f2a1b0c9d8e","station_name":"مكتب الإدارة العامة"}"""
        val result = QrPayloadParser.parse(raw) as QrParseResult.Success
        assertEquals("مكتب الإدارة العامة", result.payload.stationName)
        assertEquals("192.168.1.42", result.payload.host)
        assertEquals(47821, result.payload.port)
    }
}
