# Custom hardware profiles

Inkstack ships its EE04 and GDEP073E01 firmware with the main image. An optional
firmware builder compiles custom ESP32-S3 board and panel combinations with the
same Inkstack Wi-Fi, image delivery, and sleep code.

## Enable profile builds

Create a profile directory and a build cache directory that the builder's
container user (UID 1000) can write. Profiles only need to be readable. The following
commands use the default paths in a Compose checkout:

```sh
mkdir -p hardware-profiles hardware-builds
docker compose -f docker-compose.yml -f docker-compose.hardware.yml up -d --build
```

Set `INKSTACK_HARDWARE_PROFILES` and `INKSTACK_HARDWARE_BUILDS` before running Compose
to use different host paths. The override mounts these as `/config/hardware` and
`/config/hardware-builds` in Inkstack. The builder has access to the profiles and
cache, runs with a read-only root filesystem, and has no network access. The
first image build installs the pinned toolchain and libraries.

In Inkstack, open **Settings → General → Custom Plugins**, enable **Allow custom
hardware profiles**, and save. Valid profiles appear in the **Flash & Pair** wizard after the builder finishes. Use `docker compose -f docker-compose.yml -f docker-compose.hardware.yml
logs firmware-builder` to check build errors. Only install driver source you
trust. The driver's compiled code runs on the board, which has access to its
Wi-Fi settings and pairing credential.

## Create a profile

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
version. Changing the profile or driver triggers a new build. Paired boards keep checking
in while a profile rebuilds or custom flashing is disabled. Open **Hardware →
Board actions → Flash & Pair** and choose the board and physical panel to
install a new build on hardware.
