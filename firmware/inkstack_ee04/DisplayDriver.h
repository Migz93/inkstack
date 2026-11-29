#pragma once

#include <stdint.h>

// Coordinates are in the orientation declared by PANEL_WIDTH and PANEL_HEIGHT.
bool beginDisplay();
bool writeDisplayRow(int y, uint16_t *pixels, int width);
bool finishDisplay();
