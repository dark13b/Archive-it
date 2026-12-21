# Filesystem-First Archive with Local SQLite Index

Finalized Documents are saved as normal, human-readable PDF or image files in user-accessible disk folders rather than opaque blobs inside a database, while a lightweight local SQLite index stores correspondence metadata (subject, reference number, date, sender, recipient) for fast search. This guarantees users never have their files locked inside Archive it and can browse, copy, or back up their Archive directly from Windows Explorer.
