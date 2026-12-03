# FireBeetle USB Setup

Inkstack includes firmware for the **DFRobot FireBeetle 2 ESP32-E** wired to
two **Waveshare 7.3-inch Spectra 6 (E)** panels at 800 × 480. Each panel uses
its own SPI adapter and can show a different Inkstack screen.

1. Open the device’s **Hardware → Flash** and select the FireBeetle board
   and **2 × Waveshare 7.3-inch Spectra 6 (E)**.
2. Check the **Display connection guide**. It lists the signal GPIOs and
   board labels for both panels. Disconnect USB and the battery before
   wiring. Connect board ground to both adapters and check the adapter
   supply voltage and ribbon orientation against the hardware markings.
3. Enter the Wi-Fi settings and the local Inkstack address. Keep or edit the
   suggested **Board hostname**. Connect the board with a USB data cable, then select its CH340 serial port in
   desktop Chrome or Edge to flash and pair.
4. Assign separate 800 × 480 screens to **Display 1** and **Display 2** in
   **Hardware → Device settings**. Generate both images. Press Reset to
   wake the board and check both panels and their individual refresh
   results. Set the wake schedule on the same tab.

If the port is visible but the flasher cannot connect to the bootloader,
connect **D5 (GPIO0)** to **GND**, tap **RST**, and retry. Remove the jumper
once the chip is detected. If the firmware was written but USB setup timed
out, remove the jumper, press Reset once, and use **Connect USB and save
Wi-Fi settings** in the same wizard.

The same [network hostname settings](ee04-setup.md#change-the-network-hostname)
apply to a paired FireBeetle after it checks in with hostname-capable firmware.

The firmware uses a scratch filesystem to process one panel image at a
time. Flashing can repurpose the standard filesystem partition. Back up
any existing data in that partition before installing the firmware.

Check the board labels against the [DFRobot pinout](https://wiki.dfrobot.com/dfr0654/#pinout).
For different GPIOs, compile firmware for your wiring and list the pins in your
[custom hardware profile](custom-hardware.md#create-a-profile).

## Battery Voltage and Display Updates

On the FireBeetle 2 ESP32-E (DFR0654), the firmware measures the battery
using the [onboard A2 (GPIO34) divider](https://dfimg.dfrobot.com/nobody/wiki/fd28d987619c16281bdc4f40990e5a1c.PDF).
It checks for a stable reading over five seconds to filter out voltage
swings from the [USB charger](https://toppwr.com/uploadfile/file/20240913/66e3a33eacaf5.pdf#page=8)
when the battery connector is empty. The filter rejects a spread over 75 mV
at the ADC pin. **Hardware → Board → Battery** and **History** show the accepted voltage and percentage from the pre-sleep
check-in. An absent or unstable battery reading clears the current reading
after that check-in. Compare the reported voltage with a meter on battery power.

Expand **Hardware → Board → Battery diagnostics** to see the calibrated
battery estimate, the comparison using Inkstack v1's raw ADC conversion, the
ADC pin's minimum and maximum readings, and the first filter rejection if any.
The board sends these details with the pre-sleep check-in even when it
withholds the normal battery reading. Inkstack keeps the latest diagnostics
in memory until the next report or server restart.

The FireBeetle uses the [same percentage curve and 10% warning as the EE04](ee04-setup.md#battery-voltage-and-display-updates).
Both panels use one reading per wake to decide whether to draw the icon.
The firmware still attempts refreshes at 0%.
