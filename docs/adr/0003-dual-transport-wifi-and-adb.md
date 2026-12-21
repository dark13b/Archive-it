# Dual Local Transport (LAN Wi-Fi via QR + USB via ADB)

Archive it connects Android to Windows strictly over local channels with no internet dependency: LAN Wi-Fi paired via QR code for zero-configuration wireless scanning, and USB via ADB port forwarding for high-speed, driver-free wired operation on office PCs without Wi-Fi. We chose ADB port forwarding over Android Open Accessory (AOA) or MTP because it provides a standard TCP socket tunnel with high reliability on Windows at the cost of a one-time USB Debugging toggle on the phone.
