# Custom hardware profiles

Inkstack ships its EE04 and GDEP073E01 firmware with the main image. An optional
firmware builder compiles custom ESP32-S3 board and panel combinations with the
same Inkstack Wi-Fi, image delivery, and sleep code.

## Build Firmware When Needed

The base Compose file runs Inkstack with the bundled EE04 firmware. For
custom profiles, the hardware override in this checkout still declares an
optional `firmware-builder` service with its own restart policy. Use a
temporary build and explicitly
target `inkstack` when starting the runtime with that override so Compose
starts only the app.

On a build machine with Docker, use the `firmware-builder` image target
from the same source revision as the runtime. Prepare a directory containing
only the profiles to build and a separate output directory writable by
UID 1000. The following example uses absolute paths under the current
directory and a unique test tag and container name. Substitute your own
unused tag and name.

```sh
docker build --target firmware-builder -t inkstack-firmware:build-example .
docker run -d --name inkstack-firmware-build-example --init \
  --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges:true --pids-limit 128 --memory 2g \
  --tmpfs /tmp:rw,exec,nosuid,nodev,size=1200m \
  --mount "type=bind,src=$PWD/hardware-profiles,dst=/profiles,readonly" \
  --mount "type=bind,src=$PWD/hardware-builds,dst=/builds" \
  inkstack-firmware:build-example
docker logs inkstack-firmware-build-example
```

The builder polls until stopped. Wait for **Built firmware for …** for each
new profile. Verify that each expected bundle contains non-empty
`application.bin`, `bootloader.bin`, `boot-app.bin`, `partitions.bin` and
the library licence files. Keep the build directory structure intact.
Stop and remove the temporary container and image after verification.

```sh
docker stop inkstack-firmware-build-example
docker rm inkstack-firmware-build-example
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
