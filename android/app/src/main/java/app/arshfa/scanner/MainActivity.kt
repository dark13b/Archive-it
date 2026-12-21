package app.arshfa.scanner

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.DocumentScanner
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.Language
import androidx.compose.material.icons.rounded.QrCodeScanner
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.arshfa.scanner.data.AppLanguage
import app.arshfa.scanner.ui.ScannerTab
import app.arshfa.scanner.ui.ScannerViewModel
import app.arshfa.scanner.ui.screens.LiveQueueScreen
import app.arshfa.scanner.ui.screens.PairingScreen
import app.arshfa.scanner.ui.strings.arshfaStringsFor
import app.arshfa.scanner.ui.theme.ArshfaTheme
import app.arshfa.scanner.ui.theme.ArshfaTokens
import app.arshfa.scanner.ui.theme.ltrIsolate
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult

class MainActivity : ComponentActivity() {
    private val viewModel: ScannerViewModel by viewModels()

    private val documentScannerOptions: GmsDocumentScannerOptions by lazy {
        GmsDocumentScannerOptions.Builder()
            .setGalleryImportAllowed(false)
            .setPageLimit(30)
            .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_JPEG)
            .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL)
            .build()
    }

    private val documentScannerClient by lazy {
        GmsDocumentScanning.getClient(documentScannerOptions)
    }

    private val scanLauncher = registerForActivityResult(
        ActivityResultContracts.StartIntentSenderForResult()
    ) { result ->
        if (result.resultCode == RESULT_OK) {
            val scanResult = GmsDocumentScanningResult.fromActivityResultIntent(result.data)
            val pageUris = scanResult?.pages?.map { it.imageUri }.orEmpty()
            viewModel.enqueueCapturedPages(pageUris)
        }
    }

    @OptIn(ExperimentalMaterial3Api::class)
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)

        setContent {
            val uiState by viewModel.uiState.collectAsStateWithLifecycle()
            val strings = remember(uiState.language) { arshfaStringsFor(uiState.language) }
            var showLanguageSheet by remember { mutableStateOf(false) }

            var hasCameraPermission by remember {
                mutableStateOf(
                    ContextCompat.checkSelfPermission(
                        this,
                        Manifest.permission.CAMERA
                    ) == PackageManager.PERMISSION_GRANTED
                )
            }

            val cameraPermissionLauncher = rememberLauncherForActivityResult(
                ActivityResultContracts.RequestPermission()
            ) { granted ->
                hasCameraPermission = granted
            }

            // Remote Capture triggered from Station over WebSocket
            LaunchedEffect(Unit) {
                viewModel.triggerDocumentScan.collect {
                    vibrateAlert()
                    launchMlKitScanner(strings.playServicesRequired)
                }
            }

            ArshfaTheme(language = uiState.language) {
                Scaffold(
                    modifier = Modifier.fillMaxSize(),
                    containerColor = ArshfaTokens.Canvas,
                    contentWindowInsets = WindowInsets(0, 0, 0, 0),
                    topBar = {
                        ArshfaTopBar(
                            title = strings.appTitle,
                            versionBadge = strings.versionBadge,
                            currentLanguage = uiState.language,
                            languagePickerDesc = strings.languagePickerDesc,
                            onOpenLanguagePicker = { showLanguageSheet = true }
                        )
                    },
                    bottomBar = {
                        Surface(
                            color = ArshfaTokens.SurfaceGlass,
                            shadowElevation = 0.dp
                        ) {
                            Column {
                                HorizontalDivider(color = ArshfaTokens.Hairline.copy(alpha = 0.8f))
                                NavigationBar(
                                    containerColor = ArshfaTokens.SurfaceGlass,
                                    tonalElevation = 0.dp,
                                    windowInsets = WindowInsets.navigationBars
                                        .union(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal))
                                ) {
                                    NavigationBarItem(
                                        selected = uiState.selectedTab == ScannerTab.QUEUE,
                                        onClick = { viewModel.selectTab(ScannerTab.QUEUE) },
                                        icon = {
                                            Icon(
                                                Icons.Rounded.DocumentScanner,
                                                contentDescription = strings.navQueue
                                            )
                                        },
                                        label = { Text(strings.navQueue) },
                                        colors = navColors()
                                    )
                                    NavigationBarItem(
                                        selected = uiState.selectedTab == ScannerTab.PAIRING,
                                        onClick = { viewModel.selectTab(ScannerTab.PAIRING) },
                                        icon = {
                                            Icon(
                                                Icons.Rounded.QrCodeScanner,
                                                contentDescription = strings.navPairing
                                            )
                                        },
                                        label = { Text(strings.navPairing) },
                                        colors = navColors()
                                    )
                                }
                            }
                        }
                    }
                ) { innerPadding ->
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(innerPadding)
                            .windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal))
                            .imePadding()
                    ) {
                        when (uiState.selectedTab) {
                            ScannerTab.PAIRING -> PairingScreen(
                                uiState = uiState,
                                strings = strings,
                                hasCameraPermission = hasCameraPermission,
                                onRequestCameraPermission = {
                                    cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                                },
                                onOperatorNameChanged = viewModel::updateOperatorName,
                                onQrScanned = viewModel::onQrPayloadScanned,
                                onManualPair = viewModel::pairManually,
                                onRefreshConnection = viewModel::refreshEndpointAndConnect,
                                onUnpair = viewModel::unpair
                            )
                            ScannerTab.QUEUE -> LiveQueueScreen(
                                uiState = uiState,
                                strings = strings,
                                onStartScan = { launchMlKitScanner(strings.playServicesRequired) },
                                onRetryQueue = viewModel::retryQueueNow,
                                onClearAcked = viewModel::clearAckedHistory
                            )
                        }
                    }
                }

                if (showLanguageSheet) {
                    ModalBottomSheet(
                        onDismissRequest = { showLanguageSheet = false },
                        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
                        containerColor = ArshfaTokens.Surface,
                        shape = RoundedCornerShape(topStart = ArshfaTokens.RadiusSheet, topEnd = ArshfaTokens.RadiusSheet)
                    ) {
                        LanguagePickerSheet(
                            title = strings.languageSheetTitle,
                            selected = uiState.language,
                            onSelect = { lang ->
                                viewModel.selectLanguage(lang)
                                showLanguageSheet = false
                            }
                        )
                    }
                }
            }
        }
    }

    private fun launchMlKitScanner(fallbackError: String) {
        documentScannerClient.getStartScanIntent(this)
            .addOnSuccessListener { intentSender ->
                scanLauncher.launch(IntentSenderRequest.Builder(intentSender).build())
            }
            .addOnFailureListener { error ->
                viewModel.setScanError(error.localizedMessage ?: fallbackError)
            }
    }

    @Suppress("DEPRECATION")
    private fun vibrateAlert() {
        try {
            val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val mgr = getSystemService(VibratorManager::class.java)
                mgr?.defaultVibrator
            } else {
                getSystemService(VIBRATOR_SERVICE) as? Vibrator
            }
            vibrator?.vibrate(VibrationEffect.createOneShot(90, VibrationEffect.DEFAULT_AMPLITUDE))
        } catch (_: Exception) {
            // Haptic feedback is best-effort
        }
    }
}

@Composable
private fun ArshfaTopBar(
    title: String,
    versionBadge: String,
    currentLanguage: AppLanguage,
    languagePickerDesc: String,
    onOpenLanguagePicker: () -> Unit
) {
    Surface(
        color = ArshfaTokens.Canvas,
        tonalElevation = 0.dp
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .windowInsetsPadding(
                    WindowInsets.statusBars
                        .union(WindowInsets.displayCutout.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))
                )
                .padding(horizontal = ArshfaTokens.SpaceLg, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Box(
                    modifier = Modifier
                        .size(34.dp)
                        .background(ArshfaTokens.Accent, RoundedCornerShape(10.dp)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Rounded.DocumentScanner,
                        contentDescription = null,
                        tint = ArshfaTokens.InkOnAccent,
                        modifier = Modifier.size(19.dp)
                    )
                }
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text(
                        text = title,
                        style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Bold),
                        color = ArshfaTokens.InkPrimary
                    )
                    Surface(
                        shape = RoundedCornerShape(ArshfaTokens.RadiusPill),
                        color = ArshfaTokens.AccentSoft,
                        border = BorderStroke(1.dp, ArshfaTokens.AccentBorder)
                    ) {
                        Text(
                            text = ltrIsolate(versionBadge),
                            style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                            color = ArshfaTokens.Accent,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                        )
                    }
                }
            }

            Surface(
                shape = RoundedCornerShape(ArshfaTokens.RadiusPill),
                color = ArshfaTokens.Surface,
                border = BorderStroke(1.dp, ArshfaTokens.Hairline),
                modifier = Modifier
                    .clip(RoundedCornerShape(ArshfaTokens.RadiusPill))
                    .clickable(onClick = onOpenLanguagePicker)
                    .defaultMinSize(minHeight = 40.dp)
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Language,
                        contentDescription = languagePickerDesc,
                        tint = ArshfaTokens.Accent,
                        modifier = Modifier.size(16.dp)
                    )
                    Text(
                        text = currentLanguage.shortBadge,
                        style = MaterialTheme.typography.labelLarge,
                        color = ArshfaTokens.InkPrimary
                    )
                    Icon(
                        imageVector = Icons.Rounded.ExpandMore,
                        contentDescription = null,
                        tint = ArshfaTokens.InkTertiary,
                        modifier = Modifier.size(16.dp)
                    )
                }
            }
        }
    }
}

@Composable
private fun LanguagePickerSheet(
    title: String,
    selected: AppLanguage,
    onSelect: (AppLanguage) -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .navigationBarsPadding()
            .padding(horizontal = ArshfaTokens.SpaceLg, vertical = ArshfaTokens.SpaceSm)
    ) {
        Text(
            text = title,
            style = MaterialTheme.typography.titleLarge,
            color = ArshfaTokens.InkPrimary,
            modifier = Modifier.padding(bottom = ArshfaTokens.SpaceMd)
        )
        Surface(
            shape = RoundedCornerShape(ArshfaTokens.RadiusCard),
            color = ArshfaTokens.Canvas,
            border = BorderStroke(1.dp, ArshfaTokens.Hairline)
        ) {
            Column {
                AppLanguage.entries.forEachIndexed { index, lang ->
                    val isSelected = lang == selected
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .defaultMinSize(minHeight = 52.dp)
                            .clickable { onSelect(lang) }
                            .padding(horizontal = ArshfaTokens.SpaceLg, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Text(
                                text = lang.nativeName,
                                style = MaterialTheme.typography.bodyLarge.copy(
                                    fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Normal
                                ),
                                color = if (isSelected) ArshfaTokens.Accent else ArshfaTokens.InkPrimary
                            )
                            Text(
                                text = ltrIsolate(lang.code.uppercase(java.util.Locale.ROOT)),
                                style = MaterialTheme.typography.labelSmall,
                                color = ArshfaTokens.InkTertiary
                            )
                        }
                        if (isSelected) {
                            Icon(
                                imageVector = Icons.Rounded.Check,
                                contentDescription = null,
                                tint = ArshfaTokens.Accent,
                                modifier = Modifier.size(20.dp)
                            )
                        }
                    }
                    if (index < AppLanguage.entries.lastIndex) {
                        HorizontalDivider(
                            color = ArshfaTokens.Hairline.copy(alpha = 0.7f),
                            modifier = Modifier.padding(horizontal = ArshfaTokens.SpaceLg)
                        )
                    }
                }
            }
        }
        Spacer(Modifier.height(ArshfaTokens.SpaceLg))
    }
}

@Composable
private fun navColors() = NavigationBarItemDefaults.colors(
    selectedIconColor = ArshfaTokens.Accent,
    selectedTextColor = ArshfaTokens.Accent,
    indicatorColor = ArshfaTokens.AccentSoft,
    unselectedIconColor = ArshfaTokens.InkTertiary,
    unselectedTextColor = ArshfaTokens.InkTertiary
)
