package app.arshfa.scanner.ui.components

import android.annotation.SuppressLint
import android.os.Handler
import android.os.Looper
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import app.arshfa.scanner.ui.theme.ArshfaTokens
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Live CameraX + ML Kit QR Code viewfinder for zero-configuration pairing with the Station.
 * - Resets scan debounce after 1.5s so invalid/stray QR codes never permanently freeze scanning.
 * - Unbinds CameraX cleanly on dispose so ML Kit Document Scanner acquires the camera reliably.
 */
@SuppressLint("UnsafeOptInUsageError")
@Composable
fun QrScannerView(
    onQrDetected: (String) -> Unit,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val cameraExecutor = remember { Executors.newSingleThreadExecutor() }
    val mainHandler = remember { Handler(Looper.getMainLooper()) }
    val handling = remember { AtomicBoolean(false) }
    val disposed = remember { AtomicBoolean(false) }
    val boundProviderRef = remember { mutableStateOf<ProcessCameraProvider?>(null) }
    val resetRunnable = remember { Runnable { handling.set(false) } }

    val barcodeScanner = remember {
        val options = BarcodeScannerOptions.Builder()
            .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
            .build()
        BarcodeScanning.getClient(options)
    }

    DisposableEffect(Unit) {
        onDispose {
            disposed.set(true)
            mainHandler.removeCallbacks(resetRunnable)
            try {
                boundProviderRef.value?.unbindAll()
            } catch (_: Exception) {
                // Best-effort camera release
            }
            boundProviderRef.value = null
            barcodeScanner.close()
            cameraExecutor.shutdown()
        }
    }

    Box(
        modifier = modifier
            .clip(RoundedCornerShape(16.dp))
            .background(ArshfaTokens.ViewfinderBackdrop)
    ) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { ctx ->
                val previewView = PreviewView(ctx).apply {
                    scaleType = PreviewView.ScaleType.FILL_CENTER
                }
                val cameraProviderFuture = ProcessCameraProvider.getInstance(ctx)
                cameraProviderFuture.addListener({
                    if (disposed.get()) return@addListener
                    val cameraProvider = cameraProviderFuture.get()
                    boundProviderRef.value = cameraProvider

                    val preview = Preview.Builder().build().also {
                        it.surfaceProvider = previewView.surfaceProvider
                    }
                    val analysis = ImageAnalysis.Builder()
                        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                        .build()
                        .also { imageAnalysis ->
                            imageAnalysis.setAnalyzer(cameraExecutor) { imageProxy ->
                                val mediaImage = imageProxy.image
                                if (mediaImage == null || handling.get() || disposed.get()) {
                                    imageProxy.close()
                                    return@setAnalyzer
                                }
                                val inputImage = InputImage.fromMediaImage(
                                    mediaImage,
                                    imageProxy.imageInfo.rotationDegrees
                                )
                                barcodeScanner.process(inputImage)
                                    .addOnSuccessListener { barcodes ->
                                        val value = barcodes.firstOrNull { !it.rawValue.isNullOrBlank() }?.rawValue
                                        if (value != null && !disposed.get() && handling.compareAndSet(false, true)) {
                                            onQrDetected(value)
                                            // Allow re-scanning after cooldown if the QR was invalid/stray
                                            mainHandler.removeCallbacks(resetRunnable)
                                            mainHandler.postDelayed(resetRunnable, 1_500L)
                                        }
                                    }
                                    .addOnCompleteListener {
                                        imageProxy.close()
                                    }
                            }
                        }

                    try {
                        cameraProvider.unbindAll()
                        cameraProvider.bindToLifecycle(
                            lifecycleOwner,
                            CameraSelector.DEFAULT_BACK_CAMERA,
                            preview,
                            analysis
                        )
                    } catch (_: Exception) {
                        // Camera may be unavailable in emulators without virtual back camera
                    }
                }, ContextCompat.getMainExecutor(ctx))
                previewView
            }
        )

        // Crisp corner reticle framing the QR target
        Canvas(modifier = Modifier.fillMaxSize()) {
            val frameSize = size.minDimension * 0.62f
            val left = (size.width - frameSize) / 2f
            val top = (size.height - frameSize) / 2f
            val stroke = 3.dp.toPx()
            val cornerLen = 22.dp.toPx()
            val color = Color.White.copy(alpha = 0.92f)

            drawRoundRect(
                color = Color.Black.copy(alpha = 0.18f),
                topLeft = Offset(left, top),
                size = Size(frameSize, frameSize),
                cornerRadius = CornerRadius(16.dp.toPx(), 16.dp.toPx()),
                style = Stroke(width = 1.dp.toPx())
            )

            // Top-left
            drawLine(color, Offset(left, top + cornerLen), Offset(left, top), stroke, StrokeCap.Round)
            drawLine(color, Offset(left, top), Offset(left + cornerLen, top), stroke, StrokeCap.Round)
            // Top-right
            drawLine(color, Offset(left + frameSize - cornerLen, top), Offset(left + frameSize, top), stroke, StrokeCap.Round)
            drawLine(color, Offset(left + frameSize, top), Offset(left + frameSize, top + cornerLen), stroke, StrokeCap.Round)
            // Bottom-left
            drawLine(color, Offset(left, top + frameSize - cornerLen), Offset(left, top + frameSize), stroke, StrokeCap.Round)
            drawLine(color, Offset(left, top + frameSize), Offset(left + cornerLen, top + frameSize), stroke, StrokeCap.Round)
            // Bottom-right
            drawLine(color, Offset(left + frameSize - cornerLen, top + frameSize), Offset(left + frameSize, top + frameSize), stroke, StrokeCap.Round)
            drawLine(color, Offset(left + frameSize, top + frameSize - cornerLen), Offset(left + frameSize, top + frameSize), stroke, StrokeCap.Round)
        }
    }
}
