package app.arshfa.scanner.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.sp
import app.arshfa.scanner.R
import app.arshfa.scanner.data.AppLanguage

val IbmPlexSansArabic = FontFamily(
    Font(R.font.ibm_plex_sans_arabic_regular, FontWeight.Normal),
    Font(R.font.ibm_plex_sans_arabic_medium, FontWeight.Medium),
    Font(R.font.ibm_plex_sans_arabic_semibold, FontWeight.SemiBold),
    Font(R.font.ibm_plex_sans_arabic_bold, FontWeight.Bold)
)

private val ArshfaColorScheme = lightColorScheme(
    primary = ArshfaTokens.Accent,
    onPrimary = ArshfaTokens.InkOnAccent,
    primaryContainer = ArshfaTokens.AccentSoft,
    onPrimaryContainer = ArshfaTokens.Accent,
    secondary = ArshfaTokens.Info,
    onSecondary = ArshfaTokens.InkOnAccent,
    background = ArshfaTokens.Canvas,
    onBackground = ArshfaTokens.InkPrimary,
    surface = ArshfaTokens.Surface,
    onSurface = ArshfaTokens.InkPrimary,
    surfaceVariant = ArshfaTokens.SurfaceSubtle,
    onSurfaceVariant = ArshfaTokens.InkSecondary,
    outline = ArshfaTokens.Hairline,
    error = ArshfaTokens.Danger,
    onError = ArshfaTokens.InkOnAccent,
    errorContainer = ArshfaTokens.DangerSoft,
    onErrorContainer = ArshfaTokens.Danger
)

private val ArshfaTypography = Typography(
    headlineMedium = TextStyle(
        fontFamily = IbmPlexSansArabic,
        fontWeight = FontWeight.SemiBold,
        fontSize = 24.sp,
        lineHeight = 34.sp
    ),
    titleLarge = TextStyle(
        fontFamily = IbmPlexSansArabic,
        fontWeight = FontWeight.SemiBold,
        fontSize = 19.sp,
        lineHeight = 28.sp
    ),
    titleMedium = TextStyle(
        fontFamily = IbmPlexSansArabic,
        fontWeight = FontWeight.SemiBold,
        fontSize = 15.sp,
        lineHeight = 24.sp
    ),
    bodyLarge = TextStyle(
        fontFamily = IbmPlexSansArabic,
        fontWeight = FontWeight.Normal,
        fontSize = 14.5.sp,
        lineHeight = 22.sp
    ),
    bodyMedium = TextStyle(
        fontFamily = IbmPlexSansArabic,
        fontWeight = FontWeight.Normal,
        fontSize = 14.sp,
        lineHeight = 22.sp
    ),
    labelLarge = TextStyle(
        fontFamily = IbmPlexSansArabic,
        fontWeight = FontWeight.SemiBold,
        fontSize = 14.sp,
        lineHeight = 20.sp
    ),
    labelMedium = TextStyle(
        fontFamily = IbmPlexSansArabic,
        fontWeight = FontWeight.Medium,
        fontSize = 12.sp,
        lineHeight = 18.sp
    ),
    labelSmall = TextStyle(
        fontFamily = IbmPlexSansArabic,
        fontWeight = FontWeight.Medium,
        fontSize = 11.sp,
        lineHeight = 16.sp
    )
)

@Composable
fun ArshfaTheme(
    language: AppLanguage,
    content: @Composable () -> Unit
) {
    val direction = if (language.isRtl) LayoutDirection.Rtl else LayoutDirection.Ltr
    CompositionLocalProvider(LocalLayoutDirection provides direction) {
        MaterialTheme(
            colorScheme = ArshfaColorScheme,
            typography = ArshfaTypography,
            content = content
        )
    }
}
