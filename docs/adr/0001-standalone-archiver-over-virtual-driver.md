# Standalone Desktop Archiver Over Virtual TWAIN/WIA Driver

We are building Archive it v1 as a standalone Windows desktop archiving application paired with an Android companion app, rather than a Windows TWAIN/WIA virtual scanner driver. A standalone app gives us full control over multi-page document assembly, live preview, instant archiving, and avoids Windows kernel/driver signing complexity, while keeping the transport protocol decoupled so a virtual scanner bridge can be added later if needed.
