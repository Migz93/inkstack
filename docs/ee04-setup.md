# EE04 USB setup

Inkstack supports the Seeed XIAO ePaper Display Board EE04 with a XIAO ESP32-S3 Plus
and a GooDisplay GDEP073E01 7.3-inch Spectra 6 panel. With USB and any battery
disconnected, set the EE04 jumper to **50-pin** and seat the ribbon in the
**50-pin FPC** connector. USB-C supplies power during setup. On wake, the
firmware checks in, updates the panel when an image is available, and goes
back to deep sleep. The panel keeps the last picture across power loss.

## Flash & Pair in Inkstack

Set **Settings → General → Board setup defaults** to reuse the Wi-Fi name,
password, and board-facing Inkstack address. The password stays encrypted in the
database and is retrieved only during USB setup. To use another network or
address for one board, edit the form and turn off **Use saved Wi-Fi password**
when entering a different password.

1. Open Inkstack in desktop Chrome or Edge over HTTPS or through localhost.
   Connect the EE04 to the computer running the browser with a USB data cable.
2. Open the Inkstack device and select **Hardware**. Click **Set up board** if
   this is its first pairing. For a paired device, open **Board actions → Flash & Pair**.
   Choose the **Seeed XIAO ePaper Display Board EE04** and **GooDisplay GDEP073E01**
   in the wizard, then review the Wi-Fi defaults or enter the details for this board.
3. Attach the Wi-Fi antenna and use a 2.4 GHz network. Click **Select USB board
   and flash** and choose its serial port. Inkstack installs the firmware,
   provisions Wi-Fi over USB, and waits for a check-in. If the browser loses USB
   on an already paired board, let Inkstack check for a fresh Wi-Fi connection.
   If you need to retry Wi-Fi setup, press Reset once and choose the current port
   from the wizard. The retry skips the firmware write.
4. Create or select an **800 × 480** landscape Inkstack screen, assign it under
   **Device settings → Display assignment**, and generate its image. Press Reset to wake the board
   for the first update. After a full refresh, Hardware reports **Image displayed**.

For a panel mounted upside down, use **Display → Rotation & output → Rotate
display 180°** in the screen editor. Inkstack rotates the delivered image and
keeps the current preview upright. For more about the archived PNG, see
[generation history](architecture.md#generation-history).

Under **Device settings**, set **Wake every** to a number of minutes, hours, or days. Setup sends it over
USB. You can also save the interval on an already paired board. It reads that
change on its next successful check-in. Press Reset to apply a server change
sooner. Each interval starts when the board goes to sleep. The default is one
hour, and the supported range is one minute to 30 days. When Wi-Fi is unavailable
or the server has no image, the board keeps showing the last picture and sleeps
using its saved interval.

To move a paired board to a different Wi-Fi network later, use **Flash & Pair**
with the new settings.

The Wi-Fi password is sent directly over USB. If Inkstack is behind a proxy
or opened through localhost, check **Board’s Inkstack address**. Use the
local HTTP address that the board can reach from Wi-Fi. For separate networks or VLANs, allow the board to reach the Inkstack host and port. A board joining Wi-Fi does not prove it can reach Inkstack.

## Connection status and diagnostics

The Hardware tab shows connection status separately from image delivery:

- **Sleeping** means the board reported a planned wake time. **Waking** is
  shown around that time. A board that misses it by more than 90 seconds
  appears **Offline**. Older continuously polling builds use a 90-second
  window from their last check-in.
- **Waiting for first check-in** means the paired board has not contacted
  Inkstack yet. Firmware version, Wi-Fi signal and uptime appear when reported.
- **Status unavailable** means the browser could not refresh Inkstack status.
  The displayed details are cached; this does not establish that the board is offline.
- **Image displayed** indicates that the firmware completed a panel refresh
  or that the last displayed image is still current. If the firmware reports
  **Display refresh failed**, check the ribbon, jumper and screen dimensions.
- **PNG received** indicates a download reported by older bench firmware.
  Use **Flash & Pair** to install the display firmware on a board flashed earlier.

Expand **Setup diagnostics** in the Flash & Pair wizard to see the USB
stage, firmware replies and network verification. Errors open this log
for you. **Copy diagnostics** copies only the bounded, page-local log. Wi-Fi
values and pairing credentials are excluded; arbitrary serial output is hidden
rather than copied into the log.

If USB fails to reconnect after flashing an already paired board, Inkstack
checks whether the board returns over Wi-Fi with its saved settings. It also
checks Wi-Fi if USB disconnected before acknowledging newly sent settings.
Both cases require a fresh check-in before setup is considered complete.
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

Use the browser flasher for normal setup. The Arduino CLI build below produces
a merged binary for a manual flash.

The firmware workflow provides a merged binary for a first USB flash. Use the
ESP32-S3 target and flash it at offset `0x0` if you prefer esptool. A merged
flash can overwrite stored provisioning. To rebuild from source with Arduino CLI:

```sh
arduino-cli core install esp32:esp32@3.3.11 --additional-urls https://espressif.github.io/arduino-esp32/package_esp32_index.json
arduino-cli lib install ArduinoJson@7.4.2
sh firmware/build-ee04.sh /tmp/inkstack-ee04
```

[Seeed board setup](https://wiki.seeedstudio.com/xiao_esp32s3_getting_started/) ·
[Espressif USB flashing](https://docs.espressif.com/projects/esptool/en/latest/esp32s3/esptool/basic-commands.html)

### Pair and check in

1. In Inkstack, open a device and select **Hardware → Board actions → Manual USB
   setup**. Select the EE04 and its physical panel, and create a setup credential.
2. Copy the JSON line from Inkstack. On your computer, fill in the Wi-Fi
   network name and password. Set `server` to the reachable Inkstack HTTP
   address on your trusted local network.
3. Open the board's serial monitor at **115200 baud**, select a newline ending,
   and send the JSON as a single line. The board saves the settings for reboot.
   Check for **Inkstack check-in accepted** in the monitor and **Last check-in** in
   Inkstack.
4. Assign an **800 × 480** screen under **Display assignment** and generate its
   image. The board downloads the PNG, refreshes the panel, and reports the result
   on its next check-in.

Use **Replace setup credential** to revoke the previous credential and pair
the board again. **Unpair board** removes the hardware registration and its
assignment.

[Seeed EE04 wiring guide](https://wiki.seeedstudio.com/epaper_ee04/#supported-epaper) ·
[Custom hardware profiles](custom-hardware.md)
