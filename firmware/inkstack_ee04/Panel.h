#pragma once

#include <Arduino.h>

constexpr int PANEL_WIDTH = 800;
constexpr int PANEL_HEIGHT = 480;

bool refreshPanel(uint8_t *png, int size, bool lowBattery);
