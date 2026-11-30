# Custom hardware profiles

Inkstack ships its EE04 and GDEP073E01 firmware with the main image. An optional
firmware builder compiles custom ESP32 and ESP32-S3 board and panel combinations with the
same Inkstack Wi-Fi, image delivery, and sleep code.

## Edit GPIO Wiring in Inkstack

Enable **Allow custom hardware profiles** under **Settings → General → Custom
Plugins**. Open a device and choose **Hardware → Flash → Build custom wiring**.
Pick the bundled FireBeetle template or an installed source-driver profile
with named GPIOs. Each profile uses the same board, panel dimensions and driver
as its template. Choose a new ID and adjust the signal pin numbers.

Enter the directories on the Docker host that Inkstack reads as
`/config/hardware` and `/config/hardware-builds`. For the standard override,
the defaults match the directories beside the Compose file. For a direct
`/config` bind, use the `hardware` and `hardware-builds` directories inside
that bind's host path. The profile directory must be writable by the terminal
user and the build directory by UID 1000.

Select **Generate Docker command** and copy the whole command into a Linux
shell in the matching Inkstack checkout. The command carries the profile JSON
and driver source, builds the local compiler image, and runs one container. It
installs the profile after the expected build succeeds. An identical command
can be retried and an existing profile with different contents is preserved.
You can build on another Linux Docker host and copy both directory trees
back into place. Use **Check for compiled firmware** in Flash & Pair
to select the matching profile before continuing.

## Build Firmware When Needed

Run the compiler on any Docker build machine. Use a builder from the same
Inkstack revision as the runtime so the profile fingerprint and firmware
protocol match. The commands below build the image from that revision locally.
The runtime Compose override mounts the profile and output directories.

Place the profile in `hardware-profiles/my-panel/` and create an empty
`hardware-builds` directory writable by UID 1000. Pass the profile directory
name as the last argument.

```sh
docker build --target firmware-builder -t inkstack-firmware:build-example .
docker run --rm --init \
  --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges:true --pids-limit 128 --memory 2g \
  --tmpfs /tmp:rw,exec,nosuid,nodev,size=1200m \
  --mount "type=bind,src=$PWD/hardware-profiles,dst=/profiles,readonly" \
  --mount "type=bind,src=$PWD/hardware-builds,dst=/builds" \
  inkstack-firmware:build-example my-panel
```

The builder compiles one profile, prints the bundle path and exits. A nonzero
exit indicates failure. Check that the bundle contains non-empty
`application.bin`, `bootloader.bin`, `boot-app.bin`, `partitions.bin` and the
library licences. For builds on another machine, copy the profile directory and
the matching build directory to the Inkstack host, preserving both directory
structures. Remove the unused image after verifying the bundle.

```sh
docker image rm inkstack-firmware:build-example
```

## Use a Compiled Profile

Provide separate directories for profile sources and compiled firmware.
Both must be readable by UID 1000. The hardware override uses
`./hardware-profiles` and `./hardware-builds` by default. Set
`INKSTACK_HARDWARE_PROFILES` and `INKSTACK_HARDWARE_BUILDS` to use other
paths. Both directories must exist before starting Inkstack.

```sh
docker compose -f docker-compose.yml -f docker-compose.hardware.yml up -d --build inkstack
```

Inkstack mounts the profile and build directories read-only at
`/config/hardware` and `/config/hardware-builds`. In **Settings → General →
Custom Plugins**, enable **Allow custom hardware profiles** and save.
Open **Hardware → Flash** and check that your board and panel appear in
the wizard. Only use drivers and compiled firmware you trust. Driver code
runs on the board and can access its Wi-Fi settings and pairing credential.

## FireBeetle 2 ESP32-E with two Spectra 6 panels

The [preview profile](../firmware/profiles/firebeetle-dual-spectra6/profile.json)
uses two 800 × 480 Waveshare-compatible panels and the recorded wiring from
the original Inkstack firmware. Copy the complete
`firmware/profiles/firebeetle-dual-spectra6` directory into
`hardware-profiles` and use `firebeetle-dual-spectra6` as the build argument.
In Flash & Pair, select **DFRobot FireBeetle 2 ESP32-E** to see the two
signal maps, including each GPIO and its board label where available.

Before reconnecting power, verify the adapter's power and ground terminals,
supply and logic voltage, and ribbon orientation against the physical
hardware. The profile records the signal wiring only. Verify both panels on
the bench before relying on the preview for unattended operation.

For a wiring variant, use the GPIO editor above. To edit the files manually,
copy the profile to a new directory, give the panel a new `screen.id`, and edit the `D1_*` and `D2_*` GPIO values under `pins`.
Keep the FireBeetle board ID and target. Rebuild and select the new panel
profile to flash the changed wiring. The FireBeetle firmware refreshes one
panel at a time and stages each changed PNG in a dedicated flash filesystem.
Flashing this profile reserves the board's standard filesystem partition for
that scratch space. Back up any data stored in that partition before flashing.

After pairing, assign separate Inkstack screens to **Display 1** and
**Display 2**. Generate distinguishable 800 × 480 images, verify both
refreshes and their individual status, then wait for a scheduled wake and
check that a changed image updates only the assigned panel.

## Create a Profile

Add a directory with a unique lowercase ID under the profiles directory. For
example, `hardware-profiles/my-panel/profile.json` can contain:

```json
{
  "version": 1,
  "board": {
    "id": "my-esp32-s3",
    "name": "My ESP32-S3 carrier",
    "target": "esp32-s3",
    "psram": "opi"
  },
  "screen": {
    "id": "my-panel",
    "name": "My e-paper panel",
    "width": 400,
    "height": 300,
    "connector": "SPI header"
  },
  "pins": { "SCK": 12, "MOSI": 11, "CS": 10, "BUSY": 9, "RESET": 8, "DC": 7 },
  "driver": "source"
}
```

Use `esp32-s3` for the generic ESP32-S3 target with native USB Serial enabled, or
`xiao-esp32-s3-plus` for Seeed's XIAO target. Select the installed PSRAM type
`opi`, `qspi` (generic target), or `disabled`. Without PSRAM, only images that fit
the board's available internal memory can be downloaded. Use physical GPIO
numbers. Names in `pins` become C++ constants such as `GPIO_CS`. The active
dimensions must match the dimensions of the Inkstack screen assigned to the panel.

With `driver: "source"`, place a single `driver.cpp` next to the JSON file. The
build links it against Inkstack's panel interface. Include `BoardProfile.h` for
GPIO constants, `Panel.h` for native dimensions, and `DisplayDriver.h` for the
function declarations.

- `bool beginDisplay()` initializes the controller and prepares its framebuffer.
- `bool writeDisplayRow(int y, uint16_t *pixels, int width)` consumes one RGB565
  row in top-to-bottom order. The pixel buffer is reused for the next row.
- `bool finishDisplay()` performs the physical refresh and returns true once it
  completes. Put the panel controller in its low-power state here if it needs an
  explicit power-off command. The ESP32 enters deep sleep after reporting the result.

See [the bundled display adapter](../firmware/inkstack_ee04/DisplayDriver.cpp)
for an example that delegates to Seeed_GFX2. The builder supplies Seeed_GFX2,
PNGdec, ArduinoJson and the ESP32 Arduino core. Driver source can include
the necessary controller code in the same file.

For the known EE04 Spectra 6 combination, `driver: "seeed-spectra6"` uses the
bundled C++ adapter. Set the board ID to `seeed-ee04`, target to
`xiao-esp32-s3-plus`, PSRAM to `opi`, and dimensions to 800 × 480. Omit
`pins`. That driver uses the EE04's fixed wiring. Choose a distinct screen ID
to add a profile alongside the shipped panel.

Builds are cached by the normalized JSON, driver source, and firmware build
version. Rebuild after changing the profile or driver. Existing
paired boards can keep checking in while a profile rebuilds or custom
flashing is disabled. Open **Hardware → Flash** and choose the board
and physical panel to install the new build.
