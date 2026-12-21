# Direct In-Place PDF Page Editing with Local PIN Guard

Editing pages of an already-archived Document (adding, deleting, or reordering pages) mutates the PDF page tree directly via Rust (`lopdf`) instead of storing duplicate raw page copies on disk. All mutations to archived Documents—both metadata edits and page edits or deletions—require unlocking with a locally stored hashed Admin PIN to prevent accidental or unauthorized tampering on shared office PCs.
