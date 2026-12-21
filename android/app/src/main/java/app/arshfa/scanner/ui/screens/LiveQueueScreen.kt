package app.arshfa.scanner.ui.screens

import androidx.compose.foundation.background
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Block
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.CloudUpload
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.DocumentScanner
import androidx.compose.material.icons.rounded.HourglassTop
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material.icons.rounded.VerifiedUser
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.arshfa.scanner.data.PageQueueState
import app.arshfa.scanner.data.QueuedPage
import app.arshfa.scanner.protocol.SessionMode
import app.arshfa.scanner.protocol.TrustedScannerStatus
import app.arshfa.scanner.ui.ScannerUiState
import app.arshfa.scanner.ui.components.ArshfaCard
import app.arshfa.scanner.ui.components.ArshfaPrimaryButton
import app.arshfa.scanner.ui.components.StatusBanner
import app.arshfa.scanner.ui.components.StatusPill
import app.arshfa.scanner.ui.strings.ArshfaStrings
import app.arshfa.scanner.ui.theme.ArshfaTokens
import app.arshfa.scanner.ui.theme.ltrIsolate
import java.util.Locale

@Composable
fun LiveQueueScreen(
    uiState: ScannerUiState,
    strings: ArshfaStrings,
    onStartScan: () -> Unit,
    onRetryQueue: () -> Unit,
    onClearAcked: () -> Unit,
    modifier: Modifier = Modifier
) {
    val pendingCount = uiState.pages.count { it.isPending || it.state == PageQueueState.AUTH_REJECTED }
    val hasAcked = uiState.pages.any { it.state == PageQueueState.ACKED }

    LazyColumn(
        modifier = modifier.fillMaxSize(),
        contentPadding = PaddingValues(
            start = ArshfaTokens.SpaceLg,
            end = ArshfaTokens.SpaceLg,
            top = ArshfaTokens.SpaceMd,
            bottom = ArshfaTokens.Space2xl
        ),
        verticalArrangement = Arrangement.spacedBy(ArshfaTokens.SpaceMd)
    ) {
        // Trusted Scanner status banner
        item(key = "trusted-banner") {
            when (uiState.wsState.trustedStatus) {
                TrustedScannerStatus.APPROVED -> StatusBanner(
                    title = strings.trustedApproved,
                    subtitle = "${strings.sessionModeLabel} " + if (uiState.wsState.sessionMode == SessionMode.SHARED) {
                        strings.sessionModeShared
                    } else {
                        strings.sessionModeIndividual
                    },
                    icon = Icons.Rounded.VerifiedUser,
                    containerColor = ArshfaTokens.SuccessSoft,
                    contentColor = ArshfaTokens.Success,
                    borderColor = ArshfaTokens.Success.copy(alpha = 0.22f)
                )
                TrustedScannerStatus.PENDING -> StatusBanner(
                    title = strings.trustedPending,
                    subtitle = strings.trustedPendingHint,
                    icon = Icons.Rounded.HourglassTop,
                    containerColor = ArshfaTokens.WarningSoft,
                    contentColor = ArshfaTokens.Warning,
                    borderColor = ArshfaTokens.Warning.copy(alpha = 0.22f)
                )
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
                null -> Unit
            }
        }

        // Scanner launch error feedback if ML Kit failed to open
        uiState.scanError?.let { errorMsg ->
            item(key = "scan-error") {
                StatusBanner(
                    title = strings.scanUnavailablePrefix + errorMsg,
                    subtitle = strings.scanCtaHint,
                    icon = Icons.Rounded.DocumentScanner,
                    containerColor = ArshfaTokens.DangerSoft,
                    contentColor = ArshfaTokens.Danger,
                    borderColor = ArshfaTokens.Danger.copy(alpha = 0.25f)
                )
            }
        }

        // Prominent ML Kit Document Scanner CTA card
        item(key = "scan-cta") {
            ArshfaCard(contentPadding = PaddingValues(ArshfaTokens.SpaceXl)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    StatusPill(
                        label = if (uiState.remoteCaptureNotice) strings.remoteCaptureTriggered else strings.remoteCaptureReady,
                        dotColor = if (uiState.remoteCaptureNotice) ArshfaTokens.Accent else ArshfaTokens.Info,
                        containerColor = if (uiState.remoteCaptureNotice) ArshfaTokens.AccentSoft else ArshfaTokens.InfoSoft,
                        contentColor = if (uiState.remoteCaptureNotice) ArshfaTokens.Accent else ArshfaTokens.Info
                    )
                    ConnectionBadge(uiState.wsState.connectionState, uiState.wsState.transport, strings)
                }

                Spacer(Modifier.height(ArshfaTokens.SpaceLg))

                Text(
                    text = strings.scanCtaHint,
                    style = MaterialTheme.typography.bodyMedium,
                    color = ArshfaTokens.InkSecondary
                )

                Spacer(Modifier.height(ArshfaTokens.SpaceMd))

                ArshfaPrimaryButton(
                    text = strings.scanCta,
                    icon = Icons.Rounded.DocumentScanner,
                    onClick = onStartScan,
                    modifier = Modifier.fillMaxWidth()
                )
            }
        }

        // Queue Section Header
        item(key = "queue-header") {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = ArshfaTokens.SpaceSm),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text(
                        text = strings.queueTitle,
                        style = MaterialTheme.typography.titleMedium,
                        color = ArshfaTokens.InkPrimary
                    )
                    if (pendingCount > 0) {
                        Surface(
                            shape = RoundedCornerShape(ArshfaTokens.RadiusPill),
                            color = ArshfaTokens.WarningSoft
                        ) {
                            Text(
                                text = "$pendingCount ${strings.queuePendingSummary}",
                                style = MaterialTheme.typography.labelSmall,
                                color = ArshfaTokens.Warning,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                            )
                        }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (pendingCount > 0) {
                        TextButton(onClick = onRetryQueue) {
                            Icon(Icons.Rounded.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.size(4.dp))
                            Text(strings.retryNowCta, style = MaterialTheme.typography.labelMedium)
                        }
                    } else if (hasAcked) {
                        TextButton(onClick = onClearAcked) {
                            Icon(Icons.Rounded.DeleteOutline, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.size(4.dp))
                            Text(strings.clearAckedCta, style = MaterialTheme.typography.labelMedium)
                        }
                    }
                }
            }
        }

        if (uiState.pages.isEmpty()) {
            item(key = "empty-queue") {
                ArshfaCard(contentPadding = PaddingValues(vertical = 36.dp, horizontal = ArshfaTokens.SpaceXl)) {
                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .size(52.dp)
                                .background(ArshfaTokens.SurfaceSubtle, CircleShape),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Description,
                                contentDescription = null,
                                tint = ArshfaTokens.InkTertiary,
                                modifier = Modifier.size(26.dp)
                            )
                        }
                        Text(
                            text = strings.queueEmptyTitle,
                            style = MaterialTheme.typography.titleMedium,
                            color = ArshfaTokens.InkPrimary
                        )
                        Text(
                            text = strings.queueEmptyHint,
                            style = MaterialTheme.typography.bodyMedium,
                            color = ArshfaTokens.InkTertiary
                        )
                    }
                }
            }
        } else {
            itemsIndexed(
                items = uiState.pages,
                key = { _, item -> item.pageId }
            ) { index, page ->
                PageQueueRow(
                    page = page,
                    strings = strings,
                    showDivider = index < uiState.pages.lastIndex
                )
            }
        }
    }
}

@Composable
private fun PageQueueRow(
    page: QueuedPage,
    strings: ArshfaStrings,
    showDivider: Boolean
) {
    val sizeKb = (page.sizeBytes / 1024.0).coerceAtLeast(1.0)
    val sizeText = ltrIsolate(String.format(Locale.US, "%.0f KB", sizeKb))

    Surface(
        shape = RoundedCornerShape(ArshfaTokens.RadiusControl),
        color = ArshfaTokens.Surface
    ) {
        Column {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = ArshfaTokens.SpaceLg, vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(
                    modifier = Modifier.weight(1f),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .size(40.dp)
                            .background(ArshfaTokens.SurfaceSubtle, RoundedCornerShape(10.dp)),
                        contentAlignment = Alignment.Center
                    ) {
                        when (page.state) {
                            PageQueueState.UPLOADING -> CircularProgressIndicator(
                                modifier = Modifier.size(18.dp),
                                strokeWidth = 2.dp,
                                color = ArshfaTokens.Info
                            )
                            PageQueueState.ACKED -> Icon(
                                Icons.Rounded.CheckCircle,
                                contentDescription = null,
                                tint = ArshfaTokens.Success,
                                modifier = Modifier.size(20.dp)
                            )
                            PageQueueState.QUEUED_OFFLINE -> Icon(
                                Icons.Rounded.Schedule,
                                contentDescription = null,
                                tint = ArshfaTokens.Warning,
                                modifier = Modifier.size(20.dp)
                            )
                            PageQueueState.AUTH_REJECTED -> Icon(
                                Icons.Rounded.Block,
                                contentDescription = null,
                                tint = ArshfaTokens.Danger,
                                modifier = Modifier.size(20.dp)
                            )
                        }
                    }

                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        val seqText = page.sequence?.let { " #$it" }.orEmpty()
                        Text(
                            text = "${strings.pageLabel}$seqText · ${page.pageId.take(8)}",
                            style = MaterialTheme.typography.bodyLarge.copy(
                                fontWeight = FontWeight.Medium,
                                fontFamily = FontFamily.Monospace
                            ),
                            color = ArshfaTokens.InkPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        val meta = buildString {
                            append(sizeText)
                            if (page.attempts > 1) {
                                append(" · ${strings.attemptCountLabel} ${page.attempts}")
                            }
                        }
                        Text(
                            text = meta,
                            style = MaterialTheme.typography.labelMedium,
                            color = ArshfaTokens.InkTertiary
                        )
                    }
                }

                Spacer(Modifier.size(8.dp))

                when (page.state) {
                    PageQueueState.ACKED -> StatusPill(
                        label = if (page.duplicateAck) strings.pageDuplicateAck else strings.pageAcked,
                        dotColor = ArshfaTokens.Success,
                        containerColor = ArshfaTokens.SuccessSoft,
                        contentColor = ArshfaTokens.Success
                    )
                    PageQueueState.UPLOADING -> StatusPill(
                        label = strings.pageUploading,
                        dotColor = ArshfaTokens.Info,
                        containerColor = ArshfaTokens.InfoSoft,
                        contentColor = ArshfaTokens.Info,
                        icon = Icons.Rounded.CloudUpload
                    )
                    PageQueueState.QUEUED_OFFLINE -> StatusPill(
                        label = strings.pageQueuedOffline,
                        dotColor = ArshfaTokens.Warning,
                        containerColor = ArshfaTokens.WarningSoft,
                        contentColor = ArshfaTokens.Warning
                    )
                    PageQueueState.AUTH_REJECTED -> StatusPill(
                        label = strings.pageAuthRejected,
                        dotColor = ArshfaTokens.Danger,
                        containerColor = ArshfaTokens.DangerSoft,
                        contentColor = ArshfaTokens.Danger
                    )
                }
            }
            if (showDivider) {
                HorizontalDivider(
                    color = ArshfaTokens.Hairline.copy(alpha = 0.6f),
                    modifier = Modifier.padding(horizontal = ArshfaTokens.SpaceLg)
                )
            }
        }
    }
}
