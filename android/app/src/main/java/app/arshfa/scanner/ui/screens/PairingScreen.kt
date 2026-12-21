package app.arshfa.scanner.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Block
import androidx.compose.material.icons.rounded.CameraAlt
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.LinkOff
import androidx.compose.material.icons.rounded.QrCodeScanner
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Usb
import androidx.compose.material.icons.rounded.Wifi
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.arshfa.scanner.data.WsConnectionState
import app.arshfa.scanner.protocol.ProtocolConstants
import app.arshfa.scanner.protocol.QrParseError
import app.arshfa.scanner.protocol.TransportKind
import app.arshfa.scanner.protocol.TrustedScannerStatus
import app.arshfa.scanner.ui.ScannerUiState
import app.arshfa.scanner.ui.components.ArshfaCard
import app.arshfa.scanner.ui.components.ArshfaPrimaryButton
import app.arshfa.scanner.ui.components.QrScannerView
import app.arshfa.scanner.ui.components.StatusBanner
import app.arshfa.scanner.ui.components.StatusPill
import app.arshfa.scanner.ui.strings.ArshfaStrings
import app.arshfa.scanner.ui.theme.ArshfaTokens
import app.arshfa.scanner.ui.theme.ltrIsolate

@Composable
fun PairingScreen(
    uiState: ScannerUiState,
    strings: ArshfaStrings,
    hasCameraPermission: Boolean,
    onRequestCameraPermission: () -> Unit,
    onOperatorNameChanged: (String) -> Unit,
    onQrScanned: (String) -> Unit,
    onManualPair: (host: String, port: Int, token: String) -> Unit,
    onRefreshConnection: () -> Unit,
    onUnpair: () -> Unit,
    modifier: Modifier = Modifier
) {
    var manualExpanded by rememberSaveable { mutableStateOf(false) }
    var hostInput by rememberSaveable(uiState.pairedStation?.host) {
        mutableStateOf(uiState.pairedStation?.host.orEmpty())
    }
    var portInput by rememberSaveable(uiState.pairedStation?.port) {
        mutableStateOf((uiState.pairedStation?.port ?: ProtocolConstants.DEFAULT_PORT).toString())
    }
    var tokenInput by rememberSaveable(uiState.pairedStation?.pairingToken) {
        mutableStateOf(uiState.pairedStation?.pairingToken.orEmpty())
    }

    Column(
        modifier = modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = ArshfaTokens.SpaceLg, vertical = ArshfaTokens.SpaceMd),
        verticalArrangement = Arrangement.spacedBy(ArshfaTokens.SpaceLg)
    ) {
        // Header block
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                text = strings.pairingTitle,
                style = MaterialTheme.typography.headlineMedium,
                color = ArshfaTokens.InkPrimary
            )
            Text(
                text = strings.pairingSubtitle,
                style = MaterialTheme.typography.bodyMedium,
                color = ArshfaTokens.InkSecondary
            )
        }

        // Revoked / Kicked / Capacity banner if applicable
        when (uiState.wsState.trustedStatus) {
            TrustedScannerStatus.KICKED -> StatusBanner(
                title = strings.trustedKicked,
                subtitle = strings.trustedKickedHint,
                icon = Icons.Rounded.Block,
                containerColor = ArshfaTokens.DangerSoft,
                contentColor = ArshfaTokens.Danger,
                borderColor = ArshfaTokens.Danger.copy(alpha = 0.25f)
            )
            TrustedScannerStatus.REJECTED -> StatusBanner(
                title = strings.trustedRejected,
                subtitle = strings.trustedRejectedHint,
                icon = Icons.Rounded.Block,
                containerColor = ArshfaTokens.DangerSoft,
                contentColor = ArshfaTokens.Danger,
                borderColor = ArshfaTokens.Danger.copy(alpha = 0.25f)
            )
            TrustedScannerStatus.CAPACITY_FULL -> StatusBanner(
                title = strings.trustedCapacityFull,
                subtitle = strings.trustedCapacityFullHint,
                icon = Icons.Rounded.Block,
                containerColor = ArshfaTokens.WarningSoft,
                contentColor = ArshfaTokens.Warning,
                borderColor = ArshfaTokens.Warning.copy(alpha = 0.25f)
            )
            else -> Unit
        }

        // QR Error banner
        uiState.qrError?.let { err ->
            val message = when (err) {
                QrParseError.INVALID_JSON, QrParseError.EMPTY -> strings.qrInvalidJson
                QrParseError.UNSUPPORTED_VERSION -> strings.qrUnsupportedVersion
                QrParseError.INVALID_HOST -> strings.qrInvalidHost
                QrParseError.INVALID_PORT -> strings.qrInvalidPort
                QrParseError.MISSING_TOKEN -> strings.qrMissingToken
            }
            StatusBanner(
                title = strings.qrErrorPrefix + message,
                subtitle = strings.qrHint,
                icon = Icons.Rounded.QrCodeScanner,
                containerColor = ArshfaTokens.DangerSoft,
                contentColor = ArshfaTokens.Danger,
                borderColor = ArshfaTokens.Danger.copy(alpha = 0.25f)
            )
        }

        // Auto-detected USB ADB loopback card
        ArshfaCard(contentPadding = PaddingValues(ArshfaTokens.SpaceMd)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                StatusPill(
                    label = if (uiState.usbLoopbackDetected) strings.usbDetectedBadge else strings.usbNotDetectedBadge,
                    dotColor = if (uiState.usbLoopbackDetected) ArshfaTokens.Success else ArshfaTokens.InkTertiary,
                    containerColor = if (uiState.usbLoopbackDetected) ArshfaTokens.SuccessSoft else ArshfaTokens.SurfaceSubtle,
                    contentColor = if (uiState.usbLoopbackDetected) ArshfaTokens.Success else ArshfaTokens.InkSecondary,
                    icon = Icons.Rounded.Usb
                )
                TextButton(onClick = onRefreshConnection) {
                    Icon(
                        imageVector = Icons.Rounded.Refresh,
                        contentDescription = null,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(Modifier.size(4.dp))
                    Text(strings.refreshConnectionCta, style = MaterialTheme.typography.labelMedium)
                }
            }
        }

        // Current paired Station summary (when paired)
        uiState.pairedStation?.let { station ->
            ArshfaCard {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(
                        modifier = Modifier.weight(1f),
                        verticalArrangement = Arrangement.spacedBy(2.dp)
                    ) {
                        Text(
                            text = strings.pairedStationLabel,
                            style = MaterialTheme.typography.labelMedium,
                            color = ArshfaTokens.InkTertiary
                        )
                        Text(
                            text = station.stationName.ifBlank { "${station.host}:${station.port}" },
                            style = MaterialTheme.typography.titleMedium,
                            color = ArshfaTokens.InkPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = ltrIsolate("${station.host}:${station.port}"),
                            style = MaterialTheme.typography.bodyMedium.copy(fontFamily = FontFamily.Monospace),
                            color = ArshfaTokens.InkSecondary
                        )
                    }
                    ConnectionBadge(uiState.wsState.connectionState, uiState.wsState.transport, strings)
                }
                Spacer(Modifier.height(ArshfaTokens.SpaceMd))
                OutlinedButton(
                    onClick = onUnpair,
                    shape = RoundedCornerShape(ArshfaTokens.RadiusControl),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Icon(Icons.Rounded.LinkOff, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.size(6.dp))
                    Text(strings.unpairCta, style = MaterialTheme.typography.labelLarge)
                }
            }
        }

        // QR Code Viewfinder Card
        ArshfaCard {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = strings.qrSectionTitle,
                    style = MaterialTheme.typography.titleMedium,
                    color = ArshfaTokens.InkPrimary
                )
                Icon(
                    imageVector = Icons.Rounded.QrCodeScanner,
                    contentDescription = null,
                    tint = ArshfaTokens.Accent,
                    modifier = Modifier.size(20.dp)
                )
            }
            Spacer(Modifier.height(ArshfaTokens.SpaceMd))

            if (hasCameraPermission) {
                QrScannerView(
                    onQrDetected = onQrScanned,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(230.dp)
                )
            } else {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(190.dp)
                        .background(ArshfaTokens.SurfaceSubtle, RoundedCornerShape(14.dp))
                        .padding(ArshfaTokens.SpaceLg),
                    contentAlignment = Alignment.Center
                ) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(ArshfaTokens.SpaceMd)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.CameraAlt,
                            contentDescription = null,
                            tint = ArshfaTokens.InkSecondary,
                            modifier = Modifier.size(32.dp)
                        )
                        Text(
                            text = strings.cameraPermissionTitle,
                            style = MaterialTheme.typography.bodyMedium,
                            color = ArshfaTokens.InkSecondary
                        )
                        ArshfaPrimaryButton(
                            text = strings.cameraPermissionCta,
                            onClick = onRequestCameraPermission
                        )
                    }
                }
            }

            Spacer(Modifier.height(ArshfaTokens.SpaceSm))
            Text(
                text = strings.qrHint,
                style = MaterialTheme.typography.bodyMedium,
                color = ArshfaTokens.InkTertiary
            )

            // Expandable manual fallback for testing / USB loopback
            Spacer(Modifier.height(ArshfaTokens.SpaceSm))
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { manualExpanded = !manualExpanded }
                    .padding(vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    text = strings.manualEntryToggle,
                    style = MaterialTheme.typography.labelLarge,
                    color = ArshfaTokens.Accent
                )
                Icon(
                    imageVector = if (manualExpanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                    contentDescription = null,
                    tint = ArshfaTokens.Accent
                )
            }

            AnimatedVisibility(visible = manualExpanded) {
                Column(
                    modifier = Modifier.padding(top = ArshfaTokens.SpaceSm),
                    verticalArrangement = Arrangement.spacedBy(ArshfaTokens.SpaceSm)
                ) {
                    Row(horizontalArrangement = Arrangement.spacedBy(ArshfaTokens.SpaceSm)) {
                        OutlinedTextField(
                            value = hostInput,
                            onValueChange = { hostInput = it },
                            label = { Text(strings.manualHostLabel) },
                            singleLine = true,
                            shape = RoundedCornerShape(ArshfaTokens.RadiusControl),
                            colors = textFieldColors(),
                            modifier = Modifier.weight(1.8f)
                        )
                        OutlinedTextField(
                            value = portInput,
                            onValueChange = { portInput = it.filter(Char::isDigit) },
                            label = { Text(strings.manualPortLabel) },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                            shape = RoundedCornerShape(ArshfaTokens.RadiusControl),
                            colors = textFieldColors(),
                            modifier = Modifier.weight(1f)
                        )
                    }
                    OutlinedTextField(
                        value = tokenInput,
                        onValueChange = { tokenInput = it },
                        label = { Text(strings.manualTokenLabel) },
                        singleLine = true,
                        shape = RoundedCornerShape(ArshfaTokens.RadiusControl),
                        colors = textFieldColors(),
                        modifier = Modifier.fillMaxWidth()
                    )
                    ArshfaPrimaryButton(
                        text = strings.manualConnectCta,
                        enabled = hostInput.isNotBlank() && tokenInput.isNotBlank(),
                        onClick = {
                            val port = portInput.toIntOrNull() ?: ProtocolConstants.DEFAULT_PORT
                            onManualPair(hostInput.trim(), port, tokenInput.trim())
                        },
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            }
        }

        // Scanner Identity Card
        ArshfaCard {
            Text(
                text = strings.scannerIdentitySection,
                style = MaterialTheme.typography.titleMedium,
                color = ArshfaTokens.InkPrimary
            )
            Spacer(Modifier.height(ArshfaTokens.SpaceMd))
            OutlinedTextField(
                value = uiState.operatorName,
                onValueChange = onOperatorNameChanged,
                label = { Text(strings.operatorNameLabel) },
                placeholder = { Text(strings.operatorNamePlaceholder) },
                singleLine = true,
                shape = RoundedCornerShape(ArshfaTokens.RadiusControl),
                colors = textFieldColors(),
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(Modifier.height(ArshfaTokens.SpaceMd))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = strings.scannerIdLabel,
                    style = MaterialTheme.typography.labelMedium,
                    color = ArshfaTokens.InkTertiary
                )
                Surface(
                    shape = RoundedCornerShape(ArshfaTokens.RadiusPill),
                    color = ArshfaTokens.AccentSoft,
                    border = androidx.compose.foundation.BorderStroke(1.dp, ArshfaTokens.AccentBorder)
                ) {
                    Text(
                        text = ltrIsolate(uiState.scannerId.take(13)),
                        style = MaterialTheme.typography.labelMedium.copy(
                            fontFamily = FontFamily.Monospace,
                            fontWeight = FontWeight.Medium
                        ),
                        color = ArshfaTokens.Accent,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                    )
                }
            }
        }

        Spacer(Modifier.height(ArshfaTokens.SpaceLg))
    }
}

@Composable
internal fun ConnectionBadge(
    connectionState: WsConnectionState,
    transport: TransportKind?,
    strings: ArshfaStrings
) {
    val (label, dot, bg, fg, icon) = when (connectionState) {
        WsConnectionState.CONNECTED -> {
            val tLabel = when (transport) {
                TransportKind.USB -> "${strings.statusConnected} · ${strings.transportUsb}"
                TransportKind.WIFI -> "${strings.statusConnected} · ${strings.transportWifi}"
                null -> strings.statusConnected
            }
            val tIcon = when (transport) {
                TransportKind.USB -> Icons.Rounded.Usb
                TransportKind.WIFI -> Icons.Rounded.Wifi
                null -> Icons.Rounded.CheckCircle
            }
            BadgeStyle(tLabel, ArshfaTokens.Success, ArshfaTokens.SuccessSoft, ArshfaTokens.Success, tIcon)
        }
        WsConnectionState.CONNECTING -> BadgeStyle(
            strings.statusConnecting,
            ArshfaTokens.Info,
            ArshfaTokens.InfoSoft,
            ArshfaTokens.Info,
            null
        )
        WsConnectionState.REVOKED -> BadgeStyle(
            strings.statusRevoked,
            ArshfaTokens.Danger,
            ArshfaTokens.DangerSoft,
            ArshfaTokens.Danger,
            Icons.Rounded.Block
        )
        WsConnectionState.DISCONNECTED -> BadgeStyle(
            strings.statusDisconnected,
            ArshfaTokens.InkTertiary,
            ArshfaTokens.SurfaceSubtle,
            ArshfaTokens.InkSecondary,
            null
        )
    }
    StatusPill(label = label, dotColor = dot, containerColor = bg, contentColor = fg, icon = icon)
}

private data class BadgeStyle(
    val label: String,
    val dot: androidx.compose.ui.graphics.Color,
    val bg: androidx.compose.ui.graphics.Color,
    val fg: androidx.compose.ui.graphics.Color,
    val icon: androidx.compose.ui.graphics.vector.ImageVector?
)

@Composable
private fun textFieldColors() = OutlinedTextFieldDefaults.colors(
    focusedBorderColor = ArshfaTokens.Accent,
    unfocusedBorderColor = ArshfaTokens.Hairline,
    focusedLabelColor = ArshfaTokens.Accent,
    cursorColor = ArshfaTokens.Accent,
    focusedContainerColor = ArshfaTokens.Surface,
    unfocusedContainerColor = ArshfaTokens.Surface
)
