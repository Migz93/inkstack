#include "Panel.h"

#include <PNGdec.h>
#include "DisplayDriver.h"
#include "BoardProfile.h"

#ifdef INKSTACK_FILE_PANEL
#include <LittleFS.h>
#endif

#ifdef INKSTACK_FILE_PANEL
void selectDisplayOutput(size_t output);
void cancelDisplay();
#endif

namespace {

PNG decoder;
uint16_t row[PANEL_WIDTH];
#ifdef INKSTACK_FILE_PANEL
File imageFile;
#else
bool initialized = false;
#endif

struct DrawState {
  bool lowBattery;
  int lines = 0;
};

void drawLowBatteryIcon(int y) {
  constexpr int WIDTH = 42;
  constexpr int HEIGHT = 26;
  constexpr int MARGIN = 8;
  const int iconY = y - (PANEL_HEIGHT - HEIGHT - MARGIN);
  const int left = PANEL_WIDTH - WIDTH - MARGIN;
  if (iconY < 0 || iconY >= HEIGHT || left < 0) return;

  for (int x = 0; x < WIDTH; ++x) {
    const bool body = x >= 4 && x < 34 && iconY >= 4 && iconY < 22;
    const bool inside = x >= 6 && x < 32 && iconY >= 6 && iconY < 20;
    const bool terminal = x >= 34 && x < 38 && iconY >= 9 && iconY < 17;
    const bool lowMark = x >= 8 && x < 13 && iconY >= 8 && iconY < 18;
    uint16_t colour = 0xffff;
    if ((body && !inside) || terminal) colour = 0x0000;
    if (lowMark) colour = 0xf800;
    row[left + x] = colour;
  }
}

int drawLine(PNGDRAW *line) {
  auto &state = *static_cast<DrawState *>(line->pUser);
  if (line->y != state.lines || state.lines >= PANEL_HEIGHT || line->iWidth != PANEL_WIDTH) return 0;
  decoder.getLineAsRGB565(line, row, PNG_RGB565_LITTLE_ENDIAN, 0x00ffffff);
  if (state.lowBattery) drawLowBatteryIcon(state.lines);
  if (!writeDisplayRow(state.lines, row, PANEL_WIDTH)) return 0;
  ++state.lines;
  return 1;
}

bool validHeader(const uint8_t *png) {
  // Inkstack publishes non-interlaced, 8-bit PNGs.
  static constexpr uint8_t HEADER[] = {
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 'I', 'H', 'D', 'R',
    0, 0, PANEL_WIDTH >> 8, PANEL_WIDTH & 255, 0, 0, PANEL_HEIGHT >> 8, PANEL_HEIGHT & 255, 8,
  };
  return memcmp(png, HEADER, sizeof(HEADER)) == 0 && png[28] == 0;
}

bool decodeRows(bool lowBattery) {
  DrawState state{lowBattery};
  return decoder.decode(&state, PNG_CHECK_CRC) == PNG_SUCCESS && state.lines == PANEL_HEIGHT;
}

#ifdef INKSTACK_FILE_PANEL
void *openImage(const char *filename, int32_t *size) {
  imageFile = LittleFS.open(filename, FILE_READ);
  if (!imageFile) return nullptr;
  *size = imageFile.size();
  return &imageFile;
}

void closeImage(void *handle) {
  static_cast<File *>(handle)->close();
}

int32_t readImage(PNGFILE *file, uint8_t *buffer, int32_t length) {
  return static_cast<File *>(file->fHandle)->read(buffer, length);
}

int32_t seekImage(PNGFILE *file, int32_t position) {
  return static_cast<File *>(file->fHandle)->seek(position) ? position : -1;
}
#endif

}  // namespace

#ifdef INKSTACK_FILE_PANEL
bool refreshPanelFile(const char *filename, size_t output, bool lowBattery) {
  uint8_t header[33];
  auto file = LittleFS.open(filename, FILE_READ);
  if (!file || file.read(header, sizeof(header)) != sizeof(header) || !validHeader(header)) return false;
  file.close();
  if (decoder.open(filename, openImage, closeImage, readImage, seekImage, drawLine) != PNG_SUCCESS) {
    if (imageFile) imageFile.close();
    return false;
  }

  selectDisplayOutput(output);
  const bool decoded = beginDisplay() && decodeRows(lowBattery);
  decoder.close();
  if (decoded) return finishDisplay();
  cancelDisplay();
  return false;
}
#else
bool refreshPanel(uint8_t *png, int size, bool lowBattery) {
  if (size < 33 || !validHeader(png) || decoder.openRAM(png, size, drawLine) != PNG_SUCCESS) return false;
  if (!initialized) initialized = beginDisplay();
  const bool decoded = initialized && decodeRows(lowBattery);
  decoder.close();
  return decoded && finishDisplay();
}
#endif
