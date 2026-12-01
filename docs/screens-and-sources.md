# Screens and Sources

## Set Up a Screen

1. In **Sources**, select **Add Source** and configure the provider. Sources
   can be reused across screens.
2. In **Devices**, open a device and select **Screens → Add screen**. Choose
   **Hub** or **Calendar** and set the screen dimensions in pixels.
3. Select the screen name on its card to open the editor. In **Content**,
   assign sources to slots
   and adjust the template settings. Use **Display** for typography and image
   output options. Save the screen, then select **Generate** on its card.

Hub accepts an image source, weather and system time. Calendar can combine
multiple iCal feeds in rolling or monthly views. Calendar feeds can have
individual colours.

### Calendar readability

In **Content → Events → Event text size**, choose **Larger** to make event
times more prominent and titles larger and heavier on that screen. **Standard**
keeps the existing layout. On busy days, the calendar shows as many complete
event rows as fit and adds a count for the remaining events when there is room.

In **Display**, open **Font family** to compare the same calendar sample in
each font. Inkstack includes **Atkinson Hyperlegible Next**, **Barlow Condensed**
and **Bitter**, alongside **System Sans** and **Monospace**. You can also
install a licensed TTF, OTF, WOFF or WOFF2 file in the configuration directory's `fonts/`
folder and select it by filename without the extension. The picker also
accepts a font family installed in the Inkstack runtime or a CSS font stack.

After upgrading, devices using Source Sans 3 or Inter use System Sans.
Screens using either font inherit their device font. Settings that selected
the generic Serif option now use Bitter.

## Generation and Image Links

Select **Generate** on one screen or **Generate all screens** on the device's
**Screens** tab. **Generate all** on the Devices page includes enabled devices.
The device's **History** tab shows render results, including partial Hub
output and failures.

The default global schedule runs every six hours, with generation at startup
also enabled. Set the global cron expression and time zone in **Settings**.
In a device's **Settings** tab, use the global schedule or enter a cron
override. Pausing a device excludes it from scheduled generation and
**Generate all** on the Devices page. You can still generate it manually.

Open a screen's preview to copy its **Image link**. Anyone with this URL and
network access to Inkstack can fetch the latest PNG. It starts serving an
image after the first successful generation. Use **Replace image link** to
revoke the old URL and update clients with the new one.

Use **Display → Rotation & output → Rotate display 180°** in the screen
editor for an upside-down installation. Generate again to publish the
rotated PNG. The current preview stays upright. In **History**, **Open
original PNG** serves the archived output exactly as generated.

The PNG generation schedule controls when Inkstack renders. The separate
**Wake every** setting controls when a paired board checks for an image.
See [EE04 USB Setup](ee04-setup.md#display-assignment-and-wake-interval).

## Hub Photos

Use **Folder Image Source** for a local folder. Enter the path as seen by
Inkstack. In Docker, bind-mount the folder into the container with read-only
access and use that destination as the folder path.

For a share, add **Network Folder (SMB)** and enter **Server** (hostname or
IPv4 address), **Share**, **Username** and **Password** for a read-only
account. For a domain account, enter `DOMAIN\username`. Enter the share's name before selecting **Browse
folders**. Browse starts at that share's root. Select **Use this folder**
to save the current path in the form. **Test connection** checks access and
reports a photo count when the scan can complete. Use PNG, JPEG, WebP or
BMP files. Inkstack skips SMB photos and rejects downloads from image URLs
over 32 MiB when generating a Hub screen.

Set **Background image → Photo Layout** in the Hub screen editor:

| Option | Result |
|---|---|
| **Smart** | Shows matching photos on their own. Two photos of the same unmatched shape can fill the screen side by side in landscape or stacked in portrait. A lone unmatched photo fits in full. |
| **Match screen** | Selects only photos that match the screen orientation. |

Single photos and pairs normally use a centred crop to fill their space.
URL images also use a centred crop. Set **Rotation Mode** when configuring a local folder. The SMB source
form defaults to random selection.

## Hub Weather

In the screen's **Weather** settings, choose **Current** for the latest
conditions or **Today** for a compact conditions and temperature range
summary based on the weather location's local date. Open-Meteo supplies a
daily forecast. OpenWeatherMap uses the remaining three-hour forecast
samples for that date, so the range can cover less than a full day.
**Current** can also show humidity and wind when the provider supplies them.

If a visible Hub source fails, Inkstack publishes any remaining content
and lists the missing source in generation history. If every visible
source fails, the previous PNG stays available.
