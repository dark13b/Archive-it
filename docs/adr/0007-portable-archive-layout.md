# Portable Archive Layout with Embedded SQLite Index

The SQLite index (`arshfa.db`) lives directly inside the user-selected Archive root folder and stores relative file paths, rather than living in Windows `%APPDATA%`. Archived Documents are organized on disk as `<YYYY-MM>/<Direction>/<RefNumber> - <Subject> - <Date>.pdf`. This makes the entire Archive portable via simple Copy/Paste to another PC or external drive, trading off the need to detect and flag externally moved or deleted files when the Station scans the folder.
