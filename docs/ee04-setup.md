# EE04 USB setup

Inkstack supports the Seeed XIAO ePaper Display Board EE04 with a XIAO ESP32-S3 Plus
and a GooDisplay GDEP073E01 7.3-inch Spectra 6 panel. With USB and any battery
disconnected, set the EE04 jumper to **50-pin** and seat the ribbon in the
**50-pin FPC** connector. USB-C supplies power during setup. On wake, the
firmware checks in, updates the panel when an image is available, and goes
back to deep sleep. The panel keeps the last picture across power loss.

## Flash & Pair

For repeat setups, save the Wi-Fi name, password and board-facing address
under **Settings → General → Board setup defaults**. Inkstack encrypts the
saved password and retrieves it during USB setup. Overrides apply to the
current setup. Changing the Wi-Fi name disables password reuse. To enter a
different password for the same network, clear **Use saved Wi-Fi password**.

1. Open Inkstack in desktop Chrome or Edge over HTTPS or through localhost.
   Attach the Wi-Fi antenna and connect the EE04 to the computer running
   the browser with a USB data cable. Use a 2.4 GHz network.
2. Open the Inkstack device and select **Hardware → Flash**. In **Flash &
   Pair**, choose the **Seeed XIAO ePaper Display Board EE04** and
   **GooDisplay GDEP073E01 · 7.3-inch Spectra 6**. The **Display connection
   guide** appears below the board and panel selections. This first step
   also contains **Manual USB setup** and, for paired boards, **Unpair
   board**.
3. Select **Continue**, review the Wi-Fi details, then select **Continue**
   again. For **Board’s Inkstack address**, use the local HTTP address
   reachable from the board's network. If the board uses a separate VLAN,
   allow it to reach Inkstack's host and port. Inkstack suggests a **Board
   hostname** from the device name. Change it if needed, or leave it blank
   to keep the board's saved name. With no saved name the board uses
   `inkstack-<device suffix>`.
4. Click **Select USB board and flash** and choose the board's serial
   port. Keep the cable connected while Inkstack installs firmware and
   sends the Wi-Fi settings over USB. Wait for a fresh Wi-Fi check-in.

To change a paired board's network later, open **Flash & Pair** with the
new details. Opening a new setup starts the flash flow. If you need to
retry Wi-Fi after a completed firmware write, stay in the wizard and
follow the connection checks below.

## Change the Network Hostname

On a paired board running hostname-capable firmware, open **Hardware →
Device settings → Network hostname** and select **Save hostname**. The board
saves the name on its next successful check-in and uses it the next time it
connects to Wi-Fi. After that check-in you can press Reset to apply it sooner.
Inkstack shows the last reported hostname under **Board**.

Use up to 31 ASCII letters, numbers or hyphens, starting and ending with a
letter or number. This is the name the board sends to the router over DHCP.
The router may retain an older entry until it refreshes the lease or client
list. The board does not advertise a `.local` name over mDNS.

In Manual USB setup you can add an optional `"hostname"` field to the JSON
before sending it. Leaving it out keeps the board's saved name or uses its
default hostname.

## Display Assignment and Wake Interval

Create an **800 × 480** landscape screen for the device. After pairing,
select it under **Hardware → Device settings → Display assignment** and
generate its image from **Screens**. Press Reset to wake the board for the
first update. After the panel refreshes and the board reports back,
Hardware shows **Image displayed**.

Set **Wake every** in **Hardware → Device settings** to a number of minutes,
hours or days. The default is one hour. The supported range is one minute
to 30 days. USB setup sends the selected interval to the board. On a
paired board, **Save wake interval** sends the change at the next
successful check-in. Press Reset to wake the board sooner. Each interval
starts when the board enters deep sleep. When Wi-Fi is unavailable, the
board sleeps using its saved interval and the panel keeps the last picture.

To target a time of day, choose **Wake schedule → Daily at a set time** on
a paired board. Enter a wake time and a named time zone such as
**Europe/London**, then save. Press Reset to apply the new time immediately,
or let the board pick it up at its next scheduled check-in. Inkstack sends
a delay in whole minutes until the next local occurrence. Allow time for
the current refresh before the board starts sleeping. Inkstack uses the
first occurrence of a repeated time and moves a missing time forward by
the daylight-saving gap.

To prepare fresh screens before the board wakes, enable **Smart generation**
in the device’s settings tab. Inkstack starts rendering about five minutes
before the board’s latest reported wake. With a shorter lead time it starts
as soon as the scheduler checks. The selected global or device schedule
applies when no future estimate is available.

For an upside-down installation, see [display rotation and image links](screens-and-sources.md#generation-and-image-links).

## Battery Voltage and Display Updates

The bundled EE04 firmware averages ten voltage readings before its pre-sleep
check-in. **Hardware → Board → Battery** and the board check-in details in
**History** show the voltage and estimated percentage. The percentage uses
[Seeed's XIAO battery curve](https://github.com/Seeed-Projects/OSHW-reTerminal-Series-E-D/blob/a32b1ab74c58ceb3ad1f1ccac7f1f232cee0ba8e/examples/official/SenseCraft_HMI/src/boards/xiao_diy/config.h#L6-L37),
which maps 2.91 V to 0%, 3.63 V to 20% and 4.15 V to 100%. Older reports can
show voltage alone. Compare readings with USB unplugged.

The board samples again just before drawing the image. When the rounded
percentage is at or below 10% (about 3.45 V), it draws a low-battery icon in
the panel's lower-right corner in its native orientation. It keeps attempting
refreshes at 0%. Inkstack's preview, image links and archives keep the
original PNG.

On a timed wake, the board checks in and skips the download and panel refresh
when the PNG and warning state are unchanged. A reset or a failed image
update clears the remembered image so the next update tries a full refresh.
Changing the warning state also forces a panel refresh.

## Connection Status and Diagnostics

The Hardware tab shows connection status separately from image delivery:

- **Sleeping** means the board reported a planned wake time. **Waking** is
  shown around that time. A board that misses it by more than 90 seconds
  appears **Offline**. Older continuously polling builds use a 90-second
  window from their last check-in.
- **Waiting for first check-in** means the paired board has not contacted
  Inkstack yet. Hardware shows the firmware version, latest battery and Wi-Fi
  readings, and the next expected wake when available.
- **Status unavailable** means the browser could not refresh Inkstack status.
  The displayed details are cached; this does not establish that the board is offline.
- **Image displayed** indicates that the firmware completed a panel refresh
  or that the last displayed image is still current. If the firmware reports
  **Display refresh failed**, check the ribbon, jumper and screen dimensions.
- **PNG received** indicates a download reported by older bench firmware.
  Use **Flash & Pair** to install the display firmware on a board flashed earlier.

In **History**, each **Board Check-In** row shows when the board first
checked in. Expand it to see the wake schedule, uptime, board voltage and
Wi-Fi signal.
**Expected Wake** shows the time the board was expected to wake, followed by
how early or late it first checked in. Same-day wake times share the date in
the row heading.
Hardware flags overdue pending wakes.

After updating the panel, the board reports that it is going to sleep.
History combines that report with the first check-in from the same wake
cycle, so its uptime and next expected wake are available in one row.
An early sleep report can revise a pending estimate.

Expand **Setup diagnostics** in the Flash & Pair wizard to see the USB
stage, firmware replies and network verification. Errors open this log
for you. **Copy diagnostics** copies only the bounded, page-local log. Wi-Fi
values and pairing credentials are excluded; arbitrary serial output is hidden
rather than copied into the log.

If USB fails to reconnect after flashing an already paired board, Inkstack
checks whether the board returns over Wi-Fi with its saved settings. It also
checks Wi-Fi if USB disconnected before acknowledging newly sent settings.
Both cases require a fresh check-in before setup is considered complete.
After the wait, **Check connection again** looks for a fresh check-in.
**Retry Wi-Fi setup** lets you correct the settings and select **Connect USB
and save Wi-Fi settings** without writing firmware again. If the board's
port is missing, press Reset once and wait for USB to reconnect. **Check
later** stops waiting and returns to **Hardware** while the board keeps
running. A board can join Wi-Fi before it can reach Inkstack.

Browser USB access requires a secure browser origin. If your Inkstack
installation is HTTP-only and you already have SSH access to the server,
run the following on the computer with the USB cable, replacing the account
and host with your own. Open `http://localhost:9305` in the browser and
enter the server's actual LAN HTTP address in **Board’s Inkstack address**.

```sh
ssh -N -L 9305:127.0.0.1:9305 user@inkstack-server
```

[Chrome Web Serial requirements](https://developer.chrome.com/docs/capabilities/serial)

## Manual USB Fallback

Use **Flash & Pair** to install Inkstack firmware. Manual USB setup below
lets you pair a board that already runs Inkstack firmware.

1. In Inkstack, open a device and select **Hardware → Flash**. Expand **Manual
   USB setup**, select the EE04 and its physical panel, and select
   **Create setup credential**.
2. Copy the JSON line from Inkstack. On your computer, fill in the Wi-Fi
   network name and password. Set `server` to the reachable Inkstack HTTP
   address on your trusted local network. Keep the command private. It
   contains a pairing credential and, after editing, your Wi-Fi password.
3. Open the board's serial monitor at **115200 baud**, and send the JSON as a
   single line terminated by a newline. The board saves the settings for reboot.
   Check for **Inkstack check-in accepted** in the monitor and **Last check-in** in
   Inkstack.
4. Assign an **800 × 480** screen under **Display assignment** and generate its
   image. The board downloads the PNG, refreshes the panel, and reports the result
   on its next check-in.

Use **Replace setup credential** and confirm to revoke the previous
credential and pair the board again. To remove a registration and its
display assignment, select **Unpair board** on the first wizard step and
confirm. Inkstack revokes the board's credential.

[Seeed EE04 wiring guide](https://wiki.seeedstudio.com/epaper_ee04/) ·
[Custom hardware profiles](custom-hardware.md)
