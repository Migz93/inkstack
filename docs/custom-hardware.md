# Custom hardware profiles

Inkstack ships its EE04 and GDEP073E01 firmware with the main image. An optional
firmware builder compiles custom ESP32 and ESP32-S3 board and panel combinations with the
same Inkstack Wi-Fi, image delivery, and sleep code.

## Install a Package

Put the complete package directory under `/config/hardware`. With the
Compose hardware override, use `./hardware-profiles` on the host or set
`INKSTACK_HARDWARE_PROFILES` to a different directory. The runtime reads that
one mount. The package and its contents must be readable by UID 1000.

```text
hardware/
└── my-panel/
    ├── profile.json
    ├── driver.cpp               # for a source driver
    └── firmware/
        └── <build fingerprint>/
            ├── application.bin
            ├── bootloader.bin
            ├── boot-app.bin
            ├── partitions.bin
            └── library licence files
```

For the standard Compose setup, create the host hardware directory before starting Inkstack.

```sh
docker compose -f docker-compose.yml -f docker-compose.hardware.yml up -d --build inkstack
```

In **Settings → General → Custom Plugins**, enable **Allow custom hardware
profiles** and save. Open **Hardware → Flash** to choose the installed board
and panel. Inkstack checks the package when opening Flash & Pair and offers
only firmware matching the profile and driver. Use packages from sources you
trust. The driver runs on the board and can access its Wi-Fi settings and
pairing credential.

For an earlier split installation, copy
`hardware-builds/<package>/<build fingerprint>` into
`hardware/<package>/firmware/<build fingerprint>` and keep the fingerprint
directory name. Once the new package works, the legacy mount can be removed
from your local Compose override. Inkstack still reads the earlier layout
when its old directory is available. It prefers the package build if both
are present.

## Build a Package

Maintainers can compile a profile with a builder from the same Inkstack
revision as the runtime. Put `profile.json` and the optional `driver.cpp` in
`hardware-profiles/my-panel`. Use a build workspace writable by UID 1000.

```sh
docker build --target firmware-builder -t inkstack-firmware:build-example .
docker run --rm --init \
  --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges:true --pids-limit 128 --memory 2g \
  --tmpfs /tmp:rw,exec,nosuid,nodev,size=1200m \
  --mount "type=bind,src=$PWD/hardware-profiles,dst=/packages" \
  inkstack-firmware:build-example my-panel
```

The compiler exits after writing the binaries and licence files inside that
package. Copy or archive the entire `my-panel` directory for installation.
Remove the unused builder image after verifying the bundle.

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

For a wiring variant, copy the source profile to a new directory, give the
panel a new `screen.id`, and edit the `D1_*` and `D2_*` GPIO values under
`pins`. Keep the FireBeetle board ID and target. Build a new package and
select the new panel profile to flash the changed wiring. The FireBeetle firmware refreshes one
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
