#pragma once

#include <stdint.h>

// Seeed SenseCraft HMI XIAO DIY battery curve. See THIRD_PARTY_NOTICES.md.
inline uint8_t batteryPercent(uint16_t voltageMv) {
  struct Point {
    uint16_t voltageMv;
    uint8_t percent;
  };
  constexpr Point curve[] = {
      {2910, 0}, {3060, 2}, {3150, 3}, {3220, 4}, {3280, 5},
      {3320, 6}, {3360, 7}, {3390, 8}, {3420, 9}, {3450, 10},
      {3500, 12}, {3540, 14}, {3570, 16}, {3600, 18}, {3630, 20},
      {3690, 25}, {3740, 30}, {3790, 35}, {3830, 40}, {3870, 45},
      {3910, 50}, {3940, 55}, {3980, 60}, {4010, 65}, {4040, 70},
      {4070, 75}, {4090, 80}, {4120, 85}, {4140, 90}, {4150, 100},
  };
  if (voltageMv <= curve[0].voltageMv) return curve[0].percent;
  for (unsigned i = 1; i < sizeof(curve) / sizeof(curve[0]); ++i) {
    const Point &high = curve[i];
    if (voltageMv > high.voltageMv) continue;
    const Point &low = curve[i - 1];
    const uint32_t span = high.voltageMv - low.voltageMv;
    const uint32_t offset = (voltageMv - low.voltageMv) * (high.percent - low.percent);
    return low.percent + (offset + span / 2) / span;
  }
  return curve[sizeof(curve) / sizeof(curve[0]) - 1].percent;
}
