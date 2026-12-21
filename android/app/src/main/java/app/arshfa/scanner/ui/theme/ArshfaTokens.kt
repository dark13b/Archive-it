package app.arshfa.scanner.ui.theme

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

/**
 * Arshfa Mobile design tokens — exact mirror of Arshfa/design/tokens.json (light mode).
 */
object ArshfaTokens {
    // Surfaces
    val Canvas = Color(0xFFF5F6F8)
    val CanvasSubtle = Color(0xFFEEF0F4)
    val Surface = Color(0xFFFFFFFF)
    val SurfaceSubtle = Color(0xFFEEF0F4)
    val SurfaceGlass = Color(0xD6FFFFFF) // 84% white
    val ViewfinderBackdrop = Color(0xFF0B1220)
    val Hairline = Color(0xFFE2E6EC)

    // Ink
    val InkPrimary = Color(0xFF0F172A)
    val InkSecondary = Color(0xFF475569)
    val InkTertiary = Color(0xFF64748B)
    val InkOnAccent = Color(0xFFFFFFFF)

    // Single crisp sapphire accent
    val Accent = Color(0xFF0A58CA)
    val AccentPressed = Color(0xFF06357A)
    val AccentSoft = Color(0xFFEBF3FF)
    val AccentBorder = Color(0xFFB8D4FE)

    // Semantic statuses (fg / bg / border / dot)
    val Success = Color(0xFF15803D)
    val SuccessSoft = Color(0xFFECFDF3)
    val SuccessBorder = Color(0xFFBBF7D0)
    val SuccessDot = Color(0xFF16A34A)

    val Info = Color(0xFF0A58CA)
    val InfoSoft = Color(0xFFEBF3FF)
    val InfoBorder = Color(0xFFBFDBFE)
    val InfoDot = Color(0xFF2563EB)

    val Warning = Color(0xFFB45309)
    val WarningSoft = Color(0xFFFFFBEB)
    val WarningBorder = Color(0xFFFDE68A)
    val WarningDot = Color(0xFFD97706)

    val Danger = Color(0xFFB91C1C)
    val DangerSoft = Color(0xFFFEF2F2)
    val DangerBorder = Color(0xFFFECACA)
    val DangerDot = Color(0xFFDC2626)

    val Neutral = Color(0xFF475569)
    val NeutralSoft = Color(0xFFF1F5F9)
    val NeutralBorder = Color(0xFFE2E8F0)
    val NeutralDot = Color(0xFF94A3B8)

    // Radii (tokens.json)
    val RadiusCard = 18.dp
    val RadiusControl = 14.dp
    val RadiusPill = 999.dp
    val RadiusSheet = 24.dp

    // Spacing (4dp base grid)
    val SpaceXs = 4.dp
    val SpaceSm = 8.dp
    val SpaceMd = 12.dp
    val SpaceLg = 16.dp
    val SpaceXl = 20.dp
    val Space2xl = 24.dp

    // Motion (tokens.json)
    const val PRESS_SCALE = 0.97f
    const val PRESS_DURATION_MS = 120
    const val TRANSITION_DURATION_MS = 260
}

/**
 * Wraps Latin/numeric technical tokens (IPs, ports, sizes, codes) with Unicode LTR Isolate
 * so BiDi ordering remains crisp inside Arabic RTL sentences.
 */
fun ltrIsolate(text: String): String = "\u2066$text\u2069"
