# Archive it

Local-first document scanning and administrative archiving system connecting an Android phone to a Windows PC over USB or Wi-Fi.

## Language

**Document**:
An archived official letter or paper record made of one or more scanned pages along with its correspondence metadata (subject, reference number, date, direction, sender, recipient, tags, and the Scanner identity that archived it).
_Avoid_: File, scan, item, record

**Direction**:
The administrative routing classification of a Document: Incoming (`وارد`), Outgoing (`صادر`), or Internal (`داخلي`).
_Avoid_: Type, category, status

**Tag**:
A user-defined keyword label attached to a Document for cross-cutting grouping and search.
_Avoid_: Folder, label, badge

**Trusted Scanner**:
A paired Android Scanner explicitly approved by the Station (up to 4 active devices), assigned a persistent Scanner ID and operator name for attribution, whose access can be revoked or kicked at any time.
_Avoid_: Connected phone, authorized client

**Admin PIN**:
A local numeric passcode stored on the Station that guards editing or deleting already-archived Documents (both metadata and pages).
_Avoid_: Login, user account, password

**Page**:
A single cropped, perspective-corrected, and enhanced image captured by the Scanner and ordered inside a Scan Session or Document.
_Avoid_: Photo, shot, frame, image

**Scan Session**:
An active working draft on the Station where incoming Pages are received live, reviewed, rotated, reordered, or deleted before being archived into a finalized Document.
_Avoid_: Batch, queue, capture job

**Archive**:
The user-chosen folder on disk where finalized Documents are stored as standard PDF or image files alongside a lightweight local index for search.
_Avoid_: Vault, repository, storage

**Station**:
The Windows desktop application that pairs with a Scanner, receives live Pages, collects correspondence metadata, archives Documents, and searches the Archive.
_Avoid_: Server, host, desktop client

**Scanner**:
The Android companion application that captures, crops, enhances, and transmits Pages directly to a paired Station.
_Avoid_: Mobile app, phone, camera

**Entity**:
An organization, department, office, or person that appears as the sender or recipient of a Document.
_Avoid_: Party, contact, source, target
