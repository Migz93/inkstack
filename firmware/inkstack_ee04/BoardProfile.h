#pragma once

#if !defined(ARDUINO_XIAO_ESP32S3_PLUS)
#error "Select XIAO_ESP32S3_PLUS for the Inkstack EE04 firmware."
#endif

#define INKSTACK_HAS_BATTERY_ADC
constexpr int BATTERY_ADC_PIN = 1;
constexpr int BATTERY_ADC_ENABLE_PIN = 6;

constexpr char BOARD_ID[] = "seeed-ee04";
constexpr const char *BOARD_OUTPUTS[] = { "display" };
