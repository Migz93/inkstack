// Controller initialization and refresh sequence adapted from Waveshare's
// EPD_7in3e driver. See the licence below.
#include <initializer_list>

#include "BoardProfile.h"
#include "DisplayDriver.h"
#include "Panel.h"

namespace {

struct Pins {
  int sck, mosi, cs, dc, reset, busy;
};

constexpr Pins outputs[] = {
    {GPIO_D1_SCK, GPIO_D1_MOSI, GPIO_D1_CS, GPIO_D1_DC, GPIO_D1_RST, GPIO_D1_BUSY},
    {GPIO_D2_SCK, GPIO_D2_MOSI, GPIO_D2_CS, GPIO_D2_DC, GPIO_D2_RST, GPIO_D2_BUSY},
};
static_assert(PANEL_WIDTH == 800 && PANEL_HEIGHT == 480);

const Pins *pins = nullptr;

void transfer(uint8_t value) {
  digitalWrite(pins->cs, LOW);
  for (int bit = 0; bit < 8; ++bit) {
    digitalWrite(pins->mosi, value & 0x80 ? HIGH : LOW);
    digitalWrite(pins->sck, HIGH);
    digitalWrite(pins->sck, LOW);
    value <<= 1;
  }
  digitalWrite(pins->cs, HIGH);
}

void command(uint8_t value, std::initializer_list<uint8_t> data = {}) {
  digitalWrite(pins->dc, LOW);
  transfer(value);
  digitalWrite(pins->dc, HIGH);
  for (const auto byte : data) transfer(byte);
}

bool ready() {
  const uint32_t start = millis();
  while (!digitalRead(pins->busy)) {
    if (millis() - start >= 60000) {
      Serial.println("Spectra 6 panel BUSY timeout.");
      return false;
    }
    delay(1);
  }
  return true;
}

uint8_t colour(uint16_t pixel) {
  constexpr uint16_t values[] = {0x0000, 0xffff, 0xffe0, 0xf800, 0x001f, 0x07e0};
  constexpr uint8_t codes[] = {0, 1, 2, 3, 5, 6};
  uint32_t bestDistance = UINT32_MAX;
  uint8_t bestCode = 1;
  for (size_t i = 0; i < sizeof(codes); ++i) {
    const int dr = ((pixel >> 11) - (values[i] >> 11)) * 2;
    const int dg = ((pixel >> 5) & 63) - ((values[i] >> 5) & 63);
    const int db = ((pixel & 31) - (values[i] & 31)) * 2;
    const auto distance = static_cast<uint32_t>(dr * dr + dg * dg + db * db);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestCode = codes[i];
    }
  }
  return bestCode;
}

}  // namespace

void selectDisplayOutput(size_t output) {
  pins = output < sizeof(outputs) / sizeof(outputs[0]) ? &outputs[output] : nullptr;
}

void cancelDisplay() {
  if (pins) digitalWrite(pins->reset, LOW);
}

bool beginDisplay() {
  if (!pins) return false;
  pinMode(pins->cs, OUTPUT);
  digitalWrite(pins->cs, HIGH);
  pinMode(pins->sck, OUTPUT);
  digitalWrite(pins->sck, LOW);
  pinMode(pins->mosi, OUTPUT);
  pinMode(pins->dc, OUTPUT);
  pinMode(pins->busy, INPUT);
  pinMode(pins->reset, OUTPUT);
  digitalWrite(pins->reset, HIGH);
  delay(20);
  digitalWrite(pins->reset, LOW);
  delay(2);
  digitalWrite(pins->reset, HIGH);
  delay(20);
  if (!ready()) return false;
  delay(30);

  command(0xaa, {0x49, 0x55, 0x20, 0x08, 0x09, 0x18});
  command(0x01, {0x3f});
  command(0x00, {0x5f, 0x69});
  command(0x03, {0x00, 0x54, 0x00, 0x44});
  command(0x05, {0x40, 0x1f, 0x1f, 0x2c});
  command(0x06, {0x6f, 0x1f, 0x17, 0x49});
  command(0x08, {0x6f, 0x1f, 0x17, 0x22});
  command(0x30, {0x03});
  command(0x50, {0x3f});
  command(0x60, {0x02, 0x00});
  command(0x61, {0x03, 0x20, 0x01, 0xe0});
  command(0x84, {0x01});
  command(0xe3, {0x2f});
  command(0x04);
  if (!ready()) return false;
  command(0x10);
  return true;
}

bool writeDisplayRow(int, uint16_t *pixels, int width) {
  if (width != PANEL_WIDTH) return false;
  for (int x = 0; x < width; x += 2) {
    transfer((colour(pixels[x]) << 4) | colour(pixels[x + 1]));
  }
  return true;
}

bool finishDisplay() {
  command(0x04);
  bool success = ready();
  if (success) {
    command(0x06, {0x6f, 0x1f, 0x17, 0x49});
    command(0x12, {0x00});
    success = ready();
  }
  command(0x02, {0x00});
  const bool poweredOff = ready();
  if (poweredOff) command(0x07, {0xa5});
  cancelDisplay();
  return success && poweredOff;
}

/*
Waveshare team driver licence

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
*/
