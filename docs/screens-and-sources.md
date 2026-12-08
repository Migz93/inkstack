# Screens and Sources

## Set Up a Screen

1. In **Sources**, select **Add Source** and configure the provider. Sources
   can be reused across screens.
2. In **Devices**, open a device and select **Screens → Add screen**. Choose
   **Hub**, **Calendar** or **Full Frame** and set the screen dimensions in pixels.
3. Select the screen name on its card to open the editor. In **Content**,
   assign sources to slots
   and adjust the template settings. Use **Display** for typography and image
   output options. Save the screen, then select **Generate** on its card.

Hub accepts an image source, weather and system time. Calendar can combine
multiple iCal feeds in rolling or monthly views. Calendar feeds can have
individual colours. Full Frame displays a single image source without overlays.
It uses the same Smart and Match screen photo selection as Hub. Smart layout
can place two photos in separate cells. **Auto** shows the whole photo when
Smart can only use one off-orientation photo and fills the cells otherwise.
Choose **Fill** for a centre crop or **Fit** to show the whole photo in each
cell. If one photo in a Smart pair can't be read, the other uses the whole
frame. Match screen requires the photo to match the screen's orientation,
including when the source returns just one image.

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

## AI images

In **AI Generation**, add an OpenAI connection with a project API key, model,
quality and monthly request limit. All sources on that connection share the
limit. Inkstack reserves one request before contacting OpenAI, including for a
request that later fails or is interrupted after sending. Automatic and manual
generation wait until the next scheduled interval after these failures, since
retrying could charge for the same image twice. If OpenAI explicitly rejects
the API key, Inkstack releases the reservation so a corrected key can retry
the same interval. The count resets at the start of each UTC month. A limit
of zero pauses new requests. The key is stored with Inkstack's encrypted
credentials and is never returned by the admin API.

**Keep generated images (days)** controls how long Inkstack keeps original
AI-generated PNGs in `/config/ai-images/`. The folder is flat, with dated
filenames. Enter `0`, the default, to keep images forever. A shorter setting
also applies to older images from the connection at the next daily cleanup.
Deleting a source keeps the PNGs. Removing a connection leaves its last
retention setting in effect for the images it created.

Inkstack estimates this month's spend from the text and image input tokens and
the image output tokens OpenAI returns.
Requests without token or pricing information still count toward the limit and
are marked as missing from the estimate. The editor also estimates the output
cost for the selected model, quality and image shape. Prompts and reference
photos add input costs.

The editor checks which image models the saved key can see. When adding a
connection or changing its key, use **Refresh models from OpenAI**. Inkstack
uses the documented quality options and fetches published token rates from
[LiteLLM's public price catalog](https://docs.litellm.ai/docs/proxy/model_cost_map)
up to once a day. The catalog receives no credentials, prompts or images.
Inkstack can use its last successful refresh or bundled rates if the catalog
is unavailable. Estimates use standard OpenAI rates. Use **Display currency**
on **AI Generation** to show costs in US dollars, British pounds or euros.
Inkstack stores costs in USD and converts display amounts at the latest
[ECB reference rate](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html)
it can retrieve. The same rate applies to the monthly total and per-image
quotes. If no rate is available, Inkstack shows USD until it can convert it.

In **Sources**, pick one of the image providers below. Assign the finished
source to a screen on an enabled device to start its schedule.

When you add your first AI connection from the source editor, Inkstack opens
AI Generation in a new tab and keeps your draft open. Return to the editor
after saving the connection. Use **Refresh connections** if it has yet to appear.

- **AI Artwork** creates artwork from its enabled prompts. Edit the starter
  prompts or add your own.
- **AI Photo Remix** uses one PNG, JPEG or WebP from a selected image source as
  its reference. OpenAI receives the photo and the selected editing prompt.
  While the edit is unavailable, Inkstack can use the original source selection.
  Smart and Match screen layouts choose references independently, so using
  both layouts can use two requests for the same source and interval.
- **Image Rotation** chooses among sources according to their relative weights.
  A daily 80/20 choice between an SMB folder and a remix gives the remix a 20%
  chance per day. The same interval keeps its choice across restarts. A
  selected AI source follows the rotation's interval. Choose an hourly
  interval for more frequent changes.

Image preparation runs independently of scheduled screen rendering. Select
**Generate** in the admin UI to queue any due AI image for the selected source
and see **Generating image…** while Inkstack works. The preview updates
automatically when the image is published. An image already prepared for
the current interval is reused. If Image Rotation selects an original, the
manual render uses that choice. If a requested remix fails, Full Frame reports
the error and keeps its last published image. A remix that becomes ready before
the render starts can still publish. If the interval changes during a paid
request and the current interval has no image ready, the manual job can
publish the image it just prepared when the source and screen settings
still match. Board wakes read the last published image. If an artwork source has no successful image yet, Full Frame keeps
its previous published PNG. Hub can render its other content when preparation of
an optional background fails. After a photo preparation error, the scheduler
waits a minute before retrying the remix. Select **Generate** to retry right
away. A source card shows the last AI request error, if any.

### Prompt inputs and calendar overrides

In AI Artwork or AI Photo Remix, select a weather or calendar source in
**Prompt inputs**. Use `{{weather.condition}}`, `{{weather.temperature}}`
or `{{calendar.title}}` in your prompt to include that value. The calendar
title is the first event starting that day when no override applies.
Inkstack sends only the fields used by the selected prompt. If a selected
value is unavailable, Inkstack substitutes “unavailable”. A background
weather or calendar lookup waits up to 30 seconds. If it times out, Inkstack
can still use a recent cached result.

In Image Rotation, select **Add calendar override**, then choose a calendar,
its exact event title and the image source to show. The first matching rule
wins when multiple overrides match. For a birthday,
select a remix source that references a folder of photos of that person.
Inkstack selects the override on the event's start date in the app's time
zone. A rotation assigned directly to a screen can prepare its override the
day before. Scheduled jobs prepare current images before using any remaining
requests for upcoming overrides. Inkstack compares event titles without case
differences.
A prompt containing `{{calendar.title}}` uses the matching event on an override.
If an override selects another rotation, that rotation keeps one choice for the event.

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
