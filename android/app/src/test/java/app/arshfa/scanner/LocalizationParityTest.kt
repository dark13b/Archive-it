package app.arshfa.scanner

import app.arshfa.scanner.data.AppLanguage
import app.arshfa.scanner.ui.strings.ArshfaStrings
import app.arshfa.scanner.ui.strings.arshfaStringsFor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.lang.reflect.Modifier

class LocalizationParityTest {
    @Test
    fun allEightLanguagesExistWithUniqueCodesAndDirectionality() {
        val expected = listOf("ar", "en", "tr", "hi", "zh", "de", "es", "fr")
        val actual = AppLanguage.entries.map { it.code }
        assertEquals(expected, actual)

        for (lang in AppLanguage.entries) {
            assertTrue("nativeName blank for $lang", lang.nativeName.isNotBlank())
            assertTrue("shortBadge blank for $lang", lang.shortBadge.isNotBlank())
            assertEquals("fromCode failed for ${lang.code}", lang, AppLanguage.fromCode(lang.code))
            if (lang == AppLanguage.AR) {
                assertTrue("Arabic must be RTL", lang.isRtl)
            } else {
                assertFalse("${lang.code} must be LTR", lang.isRtl)
            }
        }
    }

    @Test
    fun everyStringFieldIsNonBlankAcrossAllEightLanguages() {
        val stringFields = ArshfaStrings::class.java.declaredFields.filter {
            it.type == String::class.java && !Modifier.isStatic(it.modifiers)
        }
        assertTrue("Expected ArshfaStrings fields", stringFields.size >= 60)

        for (lang in AppLanguage.entries) {
            val bundle = arshfaStringsFor(lang)
            for (field in stringFields) {
                field.isAccessible = true
                val value = field.get(bundle) as? String
                assertTrue(
                    "Missing or blank string '${field.name}' in locale '${lang.code}'",
                    !value.isNullOrBlank()
                )
            }
            assertEquals("Archive it", bundle.appTitle)
            assertEquals("Alpha 0.0.1", bundle.versionBadge)
        }
    }
}
