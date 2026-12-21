package app.arshfa.scanner.data

import app.arshfa.scanner.protocol.ArshfaJson
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import java.io.File
import java.util.UUID

@Serializable
enum class PageQueueState {
    QUEUED_OFFLINE,
    UPLOADING,
    ACKED,
    AUTH_REJECTED
}

@Serializable
data class QueuedPage(
    val pageId: String,
    val fileName: String,
    val mimeType: String = "image/jpeg",
    val rotation: Int = 0,
    val sizeBytes: Long = 0L,
    val createdAtMs: Long,
    val state: PageQueueState = PageQueueState.QUEUED_OFFLINE,
    val attempts: Int = 0,
    val nextRetryAtMs: Long = 0L,
    val sequence: Int? = null,
    val sessionId: String? = null,
    val duplicateAck: Boolean = false,
    val lastError: String? = null
) {
    val isPending: Boolean
        get() = state == PageQueueState.QUEUED_OFFLINE || state == PageQueueState.UPLOADING
}

/**
 * Crash-safe disk-backed Page queue.
 * - Writes every staged Page image inside `<rootDir>/pages/<fileName>`.
 * - Persists queue state atomically to `<rootDir>/manifest.json` via temp-file rename.
 * - Deletes the staged image file ONLY after confirmed ACK (`ack == true`).
 * - Strictly idempotent by `pageId`.
 */
class PageQueueStore(
    private val rootDir: File,
    private val clockMs: () -> Long = System::currentTimeMillis,
    private val maxAckedHistory: Int = 40
) {
    private val pagesDir = File(rootDir, "pages")
    private val manifestFile = File(rootDir, "manifest.json")
    private val lock = Any()

    private val entries: MutableList<QueuedPage> = mutableListOf()
    private val _pages = MutableStateFlow<List<QueuedPage>>(emptyList())
    val pages: StateFlow<List<QueuedPage>> = _pages.asStateFlow()

    init {
        synchronized(lock) {
            rootDir.mkdirs()
            pagesDir.mkdirs()
            loadManifestLocked()
            recoverInFlightLocked()
            pruneOrphanedTempFilesLocked()
            publishLocked()
        }
    }

    /**
     * Enqueues a new captured Page bytes into app-private storage.
     * If `pageId` already exists in the manifest, returns the existing entry without duplicating.
     */
    fun enqueueBytes(
        bytes: ByteArray,
        pageId: String = UUID.randomUUID().toString(),
        mimeType: String = "image/jpeg",
        rotation: Int = 0
    ): QueuedPage = synchronized(lock) {
        entries.firstOrNull { it.pageId == pageId }?.let { return it }

        val safeId = sanitizeId(pageId)
        val ext = if (mimeType.contains("png", ignoreCase = true)) "png" else "jpg"
        val fileName = "$safeId.$ext"
        val targetFile = File(pagesDir, fileName)
        val tempFile = File(pagesDir, "$fileName.tmp")

        tempFile.writeBytes(bytes)
        if (!tempFile.renameTo(targetFile)) {
            tempFile.copyTo(targetFile, overwrite = true)
            tempFile.delete()
        }

        val entry = QueuedPage(
            pageId = pageId,
            fileName = fileName,
            mimeType = mimeType,
            rotation = normalizeRotation(rotation),
            sizeBytes = targetFile.length(),
            createdAtMs = clockMs(),
            state = PageQueueState.QUEUED_OFFLINE
        )
        entries.add(entry)
        saveManifestLocked()
        publishLocked()
        entry
    }

    fun getFile(entry: QueuedPage): File = File(pagesDir, entry.fileName)

    fun nextUploadable(nowMs: Long = clockMs()): QueuedPage? = synchronized(lock) {
        entries.firstOrNull {
            it.state == PageQueueState.QUEUED_OFFLINE && it.nextRetryAtMs <= nowMs
        }
    }

    /**
     * Atomically selects the next due QUEUED_OFFLINE Page and transitions it to UPLOADING.
     */
    fun claimNextUploadable(nowMs: Long = clockMs()): QueuedPage? = synchronized(lock) {
        val idx = entries.indexOfFirst {
            it.state == PageQueueState.QUEUED_OFFLINE && it.nextRetryAtMs <= nowMs
        }
        if (idx < 0) return null
        val updated = entries[idx].copy(
            state = PageQueueState.UPLOADING,
            attempts = entries[idx].attempts + 1,
            lastError = null
        )
        entries[idx] = updated
        saveManifestLocked()
        publishLocked()
        updated
    }

    fun markUploading(pageId: String): QueuedPage? = synchronized(lock) {
        val idx = entries.indexOfFirst { it.pageId == pageId }
        if (idx < 0) return null
        val current = entries[idx]
        if (current.state == PageQueueState.ACKED) return current
        val updated = current.copy(
            state = PageQueueState.UPLOADING,
            attempts = current.attempts + 1,
            lastError = null
        )
        entries[idx] = updated
        saveManifestLocked()
        publishLocked()
        updated
    }

    /**
     * Marks a Page as ACKed by the Station and deletes its local staged image file.
     */
    fun markAcked(
        pageId: String,
        sequence: Int?,
        sessionId: String?,
        duplicate: Boolean
    ): QueuedPage? = synchronized(lock) {
        val idx = entries.indexOfFirst { it.pageId == pageId }
        if (idx < 0) return null
        val current = entries[idx]

        // Clean up staged image strictly AFTER confirmed ACK
        val stagedFile = File(pagesDir, current.fileName)
        if (stagedFile.exists()) {
            stagedFile.delete()
        }

        val updated = current.copy(
            state = PageQueueState.ACKED,
            sequence = sequence,
            sessionId = sessionId,
            duplicateAck = duplicate,
            nextRetryAtMs = 0L,
            lastError = null
        )
        entries[idx] = updated
        trimAckedHistoryLocked()
        saveManifestLocked()
        publishLocked()
        updated
    }

    fun markRetryScheduled(
        pageId: String,
        backoffMs: Long,
        error: String
    ): QueuedPage? = synchronized(lock) {
        val idx = entries.indexOfFirst { it.pageId == pageId }
        if (idx < 0) return null
        val current = entries[idx]
        if (current.state == PageQueueState.ACKED) return current
        val updated = current.copy(
            state = PageQueueState.QUEUED_OFFLINE,
            nextRetryAtMs = clockMs() + backoffMs.coerceAtLeast(0L),
            lastError = error
        )
        entries[idx] = updated
        saveManifestLocked()
        publishLocked()
        updated
    }

    fun markAuthRejected(pageId: String, error: String): QueuedPage? = synchronized(lock) {
        val idx = entries.indexOfFirst { it.pageId == pageId }
        if (idx < 0) return null
        val current = entries[idx]
        if (current.state == PageQueueState.ACKED) return current
        val updated = current.copy(
            state = PageQueueState.AUTH_REJECTED,
            nextRetryAtMs = 0L,
            lastError = error
        )
        entries[idx] = updated
        saveManifestLocked()
        publishLocked()
        updated
    }

    /**
     * Resets backoff timers so queued or auth-blocked pages retry immediately (e.g. on reconnect or re-approval).
     */
    fun releaseForImmediateRetry(includeAuthRejected: Boolean = false) = synchronized(lock) {
        var changed = false
        for (i in entries.indices) {
            val e = entries[i]
            val shouldReset = (e.state == PageQueueState.QUEUED_OFFLINE && e.nextRetryAtMs > 0L) ||
                (includeAuthRejected && e.state == PageQueueState.AUTH_REJECTED)
            if (shouldReset) {
                entries[i] = e.copy(
                    state = PageQueueState.QUEUED_OFFLINE,
                    nextRetryAtMs = 0L,
                    lastError = null
                )
                changed = true
            }
        }
        if (changed) {
            saveManifestLocked()
            publishLocked()
        }
    }

    fun clearAckedHistory() = synchronized(lock) {
        val removed = entries.removeAll { it.state == PageQueueState.ACKED }
        if (removed) {
            saveManifestLocked()
            publishLocked()
        }
    }

    fun pendingCount(): Int = synchronized(lock) {
        entries.count { it.isPending || it.state == PageQueueState.AUTH_REJECTED }
    }

    fun snapshot(): List<QueuedPage> = synchronized(lock) {
        entries.sortedByDescending { it.createdAtMs }
    }

    private fun loadManifestLocked() {
        if (!manifestFile.exists()) return
        try {
            val raw = manifestFile.readText(Charsets.UTF_8)
            val decoded = ArshfaJson.decodeFromString(ListSerializer(QueuedPage.serializer()), raw)
            entries.clear()
            entries.addAll(decoded)
        } catch (_: Exception) {
            // Preserve corrupt manifest backup for diagnostics instead of crashing
            val backup = File(rootDir, "manifest.corrupt.${clockMs()}.bak")
            manifestFile.copyTo(backup, overwrite = true)
            entries.clear()
        }
    }

    private fun recoverInFlightLocked() {
        var changed = false
        for (i in entries.indices) {
            val e = entries[i]
            if (e.state == PageQueueState.UPLOADING) {
                entries[i] = e.copy(state = PageQueueState.QUEUED_OFFLINE, nextRetryAtMs = 0L)
                changed = true
            }
        }
        if (changed) saveManifestLocked()
    }

    private fun pruneOrphanedTempFilesLocked() {
        pagesDir.listFiles()?.forEach { file ->
            if (file.name.endsWith(".tmp")) {
                file.delete()
            }
        }
    }

    private fun trimAckedHistoryLocked() {
        val acked = entries.filter { it.state == PageQueueState.ACKED }.sortedByDescending { it.createdAtMs }
        if (acked.size <= maxAckedHistory) return
        val toRemoveIds = acked.drop(maxAckedHistory).map { it.pageId }.toSet()
        entries.removeAll { it.pageId in toRemoveIds }
    }

    private fun saveManifestLocked() {
        val encoded = ArshfaJson.encodeToString(ListSerializer(QueuedPage.serializer()), entries)
        val tmp = File(rootDir, "manifest.json.tmp")
        tmp.writeText(encoded, Charsets.UTF_8)
        if (!tmp.renameTo(manifestFile)) {
            tmp.copyTo(manifestFile, overwrite = true)
            tmp.delete()
        }
    }

    private fun publishLocked() {
        _pages.value = entries.sortedByDescending { it.createdAtMs }
    }

    private fun sanitizeId(raw: String): String =
        raw.replace(Regex("[^a-zA-Z0-9_-]"), "_").ifBlank { UUID.randomUUID().toString() }

    private fun normalizeRotation(rotation: Int): Int {
        val mod = ((rotation % 360) + 360) % 360
        return when (mod) {
            0, 90, 180, 270 -> mod
            else -> 0
        }
    }
}
