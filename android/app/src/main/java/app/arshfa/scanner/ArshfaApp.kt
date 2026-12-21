package app.arshfa.scanner

import android.app.Application
import app.arshfa.scanner.data.EndpointSelector
import app.arshfa.scanner.data.PageQueueStore
import app.arshfa.scanner.data.ScannerPreferences
import app.arshfa.scanner.data.UploadEngine
import app.arshfa.scanner.data.WsControlClient
import okhttp3.OkHttpClient
import java.io.File
import java.util.concurrent.TimeUnit

class ArshfaApp : Application() {
    lateinit var preferences: ScannerPreferences
        private set
    lateinit var queueStore: PageQueueStore
        private set
    lateinit var okHttpClient: OkHttpClient
        private set
    lateinit var endpointSelector: EndpointSelector
        private set
    lateinit var uploadEngine: UploadEngine
        private set
    lateinit var wsControlClient: WsControlClient
        private set

    override fun onCreate() {
        super.onCreate()
        preferences = ScannerPreferences(this)
        queueStore = PageQueueStore(File(filesDir, "arshfa_page_queue"))
        okHttpClient = OkHttpClient.Builder()
            .connectTimeout(4, TimeUnit.SECONDS)
            .readTimeout(20, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .pingInterval(20, TimeUnit.SECONDS)
            .build()
        endpointSelector = EndpointSelector(okHttpClient)
        uploadEngine = UploadEngine(okHttpClient, queueStore)
        wsControlClient = WsControlClient(okHttpClient)
    }
}
