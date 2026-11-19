# EE04 USB setup

The first Inkstack firmware target is Seeed's XIAO ePaper Display Board EE04
with a XIAO ESP32-S3 Plus. For the USB bench test, connect the board with a
USB-C data cable and leave the display connections empty. The firmware leaves
the display pins idle and sends a check-in every 30 seconds while it is online.

## Flash & Pair in Inkstack

1. Open Inkstack in desktop Chrome or Edge over HTTPS or through localhost.
   Connect the EE04 to the computer running the browser with a USB data cable.
2. Open the Inkstack device, select **Hardware**, choose the EE04, then click
   **Flash & Pair**. Enter the Wi-Fi network name, password, and the local HTTP address the board will use to reach Inkstack. Attach the Wi-Fi antenna and use a 2.4 GHz network.
3. Click **Select USB board and flash** and choose its serial port. Inkstack
   installs the board firmware, provisions Wi-Fi over USB, and waits for the
   first check-in. The progress steps separate firmware installation, Wi-Fi setup and the network check-in. If the USB port changes after flashing, press Reset once and use **Connect USB and save Wi-Fi settings** with the current port; firmware does not need to be written again.
4. Assign a screen and generate its image to see **PNG received** on a
   subsequent check-in.

For a board already flashed with Inkstack, choose **Set up Wi-Fi** in the
Hardware tab. This also lets you retry setup after reopening the page. Press
Reset once and select the board's current port if it was just flashed.

The Wi-Fi password is sent directly over USB. If Inkstack is behind a proxy
or opened through localhost, check **Board’s Inkstack address**. Use the
local HTTP address that the board can reach from Wi-Fi. For separate networks or VLANs, allow the board to reach the Inkstack host and port. A board joining Wi-Fi does not prove it can reach Inkstack.

## Connection status and diagnostics

The Hardware tab shows connection status separately from image delivery:

- **Online** means a check-in arrived within the last 90 seconds. The current
  firmware checks in every 30 seconds; **Offline** means that window elapsed.
- **Waiting for first check-in** means the paired board has not contacted
  Inkstack yet. Firmware version, Wi-Fi signal and uptime appear when reported.
- **Status unavailable** means the browser could not refresh Inkstack status.
  The displayed details are cached; this does not establish that the board is offline.
- **PNG received** is the last reported successful image download, with its
  report time. It does not prove a panel refreshed. A missing image needs to
  be generated first; failed downloads retry automatically.

Expand **Setup diagnostics** in Flash & Pair or Set up Wi-Fi to see the USB
stage, firmware replies and network verification. Errors open this log
for you. **Copy diagnostics** copies only the bounded, page-local log. Wi-Fi
values and pairing credentials are excluded; arbitrary serial output is hidden
rather than copied into the log.

If settings were sent but USB disconnected before acknowledging them, Inkstack
checks for a new Wi-Fi check-in before declaring setup incomplete. Verification
requires a new check-in, so an earlier connection cannot count as success.
After the wait, **Check connection again** retries without flashing or changing
settings. **Retry Wi-Fi setup** lets you correct the settings. **Check later**
stops waiting and returns to the Hardware tab while the board keeps running.

Browser USB access requires a secure browser origin. If your Inkstack
installation is HTTP-only and you already have SSH access to the server,
run the following on the computer with the USB cable, replacing the account
and host with your own. Open `http://localhost:9305` in the browser and
enter the server's actual LAN HTTP address in **Board’s Inkstack address**.

```sh
ssh -N -L 9305:127.0.0.1:9305 user@inkstack-server
```

[Chrome Web Serial requirements](https://developer.chrome.com/docs/capabilities/serial)

## Manual USB fallback
### Flash the test build

In Arduino IDE, add Espressif's ESP32 board index, install **esp32 3.3.11**,
and install **ArduinoJson 7.4.2** from the library manager. Open
`firmware/inkstack_ee04/inkstack_ee04.ino`, select **XIAO_ESP32S3_PLUS** and its
USB port, then upload. Keep USB CDC on boot enabled.

The firmware workflow provides a merged binary for a first USB flash. Use the
ESP32-S3 target and flash it at offset `0x0` if you prefer esptool. A merged
flash can overwrite stored provisioning. To rebuild from source with Arduino CLI:

```sh
arduino-cli core install esp32:esp32@3.3.11 --additional-urls https://espressif.github.io/arduino-esp32/package_esp32_index.json
arduino-cli lib install ArduinoJson@7.4.2
arduino-cli compile --fqbn esp32:esp32:XIAO_ESP32S3_Plus --output-dir /tmp/inkstack-ee04 firmware/inkstack_ee04
```

[Seeed board setup](https://wiki.seeedstudio.com/xiao_esp32s3_getting_started/) ·
[Espressif USB flashing](https://docs.espressif.com/projects/esptool/en/latest/esp32s3/esptool/basic-commands.html)

### Pair and check in

1. In Inkstack, open a device and select **Hardware**. Select the EE04 and
   open **Manual USB setup**, and create a setup credential.
2. Copy the JSON line from Inkstack. On your computer, fill in the Wi-Fi
   network name and password. Set `server` to the reachable Inkstack HTTP
   address on your local network. Use the trusted LAN for this bench firmware.
3. Open the board's serial monitor at **115200 baud**, select a newline ending,
   and send the JSON as a single line. The board saves the settings for reboot.
   Check for **Inkstack check-in accepted** in the monitor and **Last seen** in
   Inkstack.
4. Optionally assign a screen under **Display assignment** and generate its
   image. The board streams the PNG and reports the result on its next check-in.
   **PNG received** indicates that the transfer completed and had a PNG
   signature. It does not indicate that a panel refreshed.

Use **Replace setup credential** to revoke the previous credential and pair
the board again. **Unpair board** removes the hardware registration and its
assignment.

When the screen arrives, identify its exact model and check Seeed's supported
panel list. The EE04 uses the matching 24- or 50-pin port and a physical jumper
set to the same pin count. The bench build leaves panel driving and battery
measurements for hardware validation. [Seeed EE04 wiring guide](https://wiki.seeedstudio.com/epaper_ee04/#supported-epaper)
