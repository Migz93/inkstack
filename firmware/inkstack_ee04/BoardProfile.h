#pragma once

#if !defined(ARDUINO_XIAO_ESP32S3_PLUS)
#error "Select XIAO_ESP32S3_PLUS for the Inkstack EE04 firmware."
#endif

constexpr char BOARD_ID[] = "seeed-ee04";
constexpr const char *BOARD_OUTPUTS[] = { "display" };
