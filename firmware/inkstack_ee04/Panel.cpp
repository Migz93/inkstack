#include "Panel.h"

#include <PNGdec.h>
#include "DisplayDriver.h"

namespace {

PNG decoder;
uint16_t row[PANEL_WIDTH];
bool initialized = false;

int drawLine(PNGDRAW *line) {
  auto &lines = *static_cast<int *>(line->pUser);
  if (line->y != lines || lines >= PANEL_HEIGHT || line->iWidth != PANEL_WIDTH) return 0;
  decoder.getLineAsRGB565(line, row, PNG_RGB565_LITTLE_ENDIAN, 0x00ffffff);
  if (!writeDisplayRow(lines, row, PANEL_WIDTH)) return 0;
  ++lines;
  return 1;
}

}  // namespace

bool refreshPanel(uint8_t *png, int size) {
  // Inkstack publishes non-interlaced, 8-bit PNGs. Check the IHDR before decoding.
  static constexpr uint8_t HEADER[] = {
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 'I', 'H', 'D', 'R',
    0, 0, PANEL_WIDTH >> 8, PANEL_WIDTH & 255, 0, 0, PANEL_HEIGHT >> 8, PANEL_HEIGHT & 255, 8,
  };
  if (size < 33 || memcmp(png, HEADER, sizeof(HEADER)) != 0 || png[28] != 0 ||
      decoder.openRAM(png, size, drawLine) != PNG_SUCCESS) return false;

  if (!initialized) initialized = beginDisplay();
  int lines = 0;
  const bool decoded = initialized && decoder.decode(&lines, PNG_CHECK_CRC) == PNG_SUCCESS && lines == PANEL_HEIGHT;
  decoder.close();
  return decoded && finishDisplay();
}
