#include "DisplayDriver.h"

#include <Seeed_GFX.h>

namespace {
Seeed_GFX display(Seeed_Product::Seeed_ePaper_7INCH3_C);
}

bool beginDisplay() {
  return display.begin();
}

bool writeDisplayRow(int y, uint16_t *pixels, int width) {
  display.pushImage(0, y, width, 1, pixels);
  return true;
}

bool finishDisplay() {
  const auto result = display.refresh();
  if (!result) Serial.println(result.message);
  return static_cast<bool>(result);
}
