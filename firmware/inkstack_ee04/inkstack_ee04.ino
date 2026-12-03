#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <WiFi.h>
#include <esp_heap_caps.h>
#include <esp_sleep.h>
#include <esp_system.h>
#include <algorithm>
#include <memory>

#include "BoardProfile.h"
#include "Panel.h"

#ifdef INKSTACK_HAS_BATTERY_ADC
#include "BatteryCurve.h"
#endif

#ifdef INKSTACK_FILE_PANEL
#include <LittleFS.h>
#endif

namespace {

#ifdef INKSTACK_FILE_PANEL
constexpr char FIRMWARE_VERSION[] = "0.7.2-firebeetle-battery";
#else
constexpr char FIRMWARE_VERSION[] = "0.7.1-battery";
#endif
constexpr uint32_t DEFAULT_WAKE_SECONDS = 3600;
constexpr uint32_t WIFI_CONNECT_TIMEOUT_MS = 20000;
constexpr uint32_t USB_SETUP_WINDOW_MS = 90000;
constexpr uint32_t RESET_USB_GRACE_MS = 8000;
constexpr size_t MAX_COMMAND = 1024;
// Arduino-ESP32's NetworkManager reserves one of its 32 bytes for NUL.
constexpr size_t MAX_HOSTNAME_LENGTH = 31;
#ifdef INKSTACK_FILE_PANEL
constexpr size_t MAX_IMAGE_BYTES = 1024 * 1024;
constexpr char IMAGE_FILE[] = "/inkstack-display.png";
#else
constexpr size_t MAX_IMAGE_BYTES = 2 * 1024 * 1024;
#endif
constexpr size_t OUTPUT_COUNT = sizeof(BOARD_OUTPUTS) / sizeof(BOARD_OUTPUTS[0]);

struct Settings {
  String server;
  String ssid;
  String password;
  String token;
  String hostname;
};

struct Report {
  String screenId;
  const char *status = nullptr;
};

Settings settings;
Report reports[OUTPUT_COUNT];
Preferences storage;
String command;
bool oversized = false;
bool configured = false;
uint32_t wakeIntervalSeconds = DEFAULT_WAKE_SECONDS;
uint32_t wifiAttemptStarted = 0;
uint32_t usbWindowStarted = 0;
uint32_t usbWindowLength = 0;
bool attemptedUpdate = false;
// RTC memory survives timer wakes without writing to flash on each refresh.
struct DisplayedImage {
  char screenId[37];
  char etag[67];  // Quoted SHA-256 from the firmware image endpoint, plus NUL.
  bool lowBattery;
};

RTC_DATA_ATTR DisplayedImage displayedImages[OUTPUT_COUNT] = {};

void forgetDisplayedImages() {
  for (auto &image : displayedImages) image = {};
}

#if defined(INKSTACK_BATTERY_ADC_RIPPLE_CHECK)
uint16_t readLegacyBatteryMv() {
  // Match the Inkstack v1 estimate for comparison with a calibrated ADC reading.
  constexpr int SAMPLE_COUNT = 8;
  constexpr float ADC_REFERENCE_MV = 3300.0f;
  constexpr float CALIBRATION = 1.0938f;
  uint32_t total = 0;
  for (int i = 0; i < SAMPLE_COUNT; ++i) {
    total += analogRead(BATTERY_ADC_PIN);
    delay(5);
  }
  return static_cast<uint16_t>(total * (ADC_REFERENCE_MV * 2.0f * CALIBRATION)
                                / (4095.0f * SAMPLE_COUNT) + 0.5f);
}

uint16_t readBatteryMv(JsonObject diagnostics) {
  // USB-only charger cycling can look like a battery reading. The tested
  // FireBeetle showed 57 mV of ADC spread on battery and 97 mV on USB alone.
  constexpr int SAMPLE_COUNT = 201;
  constexpr int SAMPLE_INTERVAL_MS = 25;
  constexpr int READS_PER_SAMPLE = 16;
  constexpr uint16_t MAX_ADC_RIPPLE_MV = 75;

  analogSetPinAttenuation(BATTERY_ADC_PIN, ADC_11db);
  const bool captureDiagnostics = !diagnostics.isNull();
  if (captureDiagnostics) {
    analogReadResolution(12);
    diagnostics["legacyMv"] = readLegacyBatteryMv();
  }
  const char *rejection = nullptr;
  uint16_t minimumMv = UINT16_MAX;
  uint16_t maximumMv = 0;
  uint32_t total = 0;
  for (int i = 0; i < SAMPLE_COUNT; ++i) {
    if (i > 0) delay(SAMPLE_INTERVAL_MS);
    uint32_t sampleTotal = 0;
    for (int reading = 0; reading < READS_PER_SAMPLE; ++reading) {
      sampleTotal += analogReadMilliVolts(BATTERY_ADC_PIN);
    }
    const uint16_t sampleMv = sampleTotal / READS_PER_SAMPLE;
    minimumMv = std::min(minimumMv, sampleMv);
    maximumMv = std::max(maximumMv, sampleMv);
    if (!rejection) {
      if (sampleMv < 1350 || sampleMv > 2175) rejection = "out_of_range";
      else if (maximumMv - minimumMv > MAX_ADC_RIPPLE_MV) rejection = "unstable";
    }
    if (rejection && !captureDiagnostics) return 0;
    total += sampleMv;
  }

  const uint16_t calibratedMv = total * 2 / SAMPLE_COUNT;
  if (captureDiagnostics) {
    diagnostics["calibratedMv"] = calibratedMv;
    diagnostics["adcMinMv"] = minimumMv;
    diagnostics["adcMaxMv"] = maximumMv;
    diagnostics["result"] = rejection ? rejection : "accepted";
  }
  return rejection ? 0 : calibratedMv;
}
#elif defined(INKSTACK_HAS_BATTERY_ADC)
uint16_t readBatteryMv() {
  constexpr int SAMPLE_COUNT = 10;

  analogSetPinAttenuation(BATTERY_ADC_PIN, ADC_11db);
  pinMode(BATTERY_ADC_ENABLE_PIN, OUTPUT);
  digitalWrite(BATTERY_ADC_ENABLE_PIN, HIGH);
  delay(5);
  uint32_t total = analogReadMilliVolts(BATTERY_ADC_PIN);
  for (int i = 1; i < SAMPLE_COUNT; ++i) {
    delay(25);
    total += analogReadMilliVolts(BATTERY_ADC_PIN);
  }
  digitalWrite(BATTERY_ADC_ENABLE_PIN, LOW);

  const uint32_t measuredMv = total * 2 / SAMPLE_COUNT;
  // Empty or unstable battery rails can read outside the cell's operating range.
  if (measuredMv < 2700 || measuredMv > 4350) return 0;
  return measuredMv;
}
#endif

bool shouldShowBatteryWarning() {
#ifdef INKSTACK_HAS_BATTERY_ADC
  constexpr uint8_t LOW_BATTERY_PERCENT = 10;
#ifdef INKSTACK_BATTERY_ADC_RIPPLE_CHECK
  // Share one presence check across both panels during the same wake.
  static const uint16_t voltageMv = readBatteryMv(JsonObject{});
#else
  const uint16_t voltageMv = readBatteryMv();
#endif
  return voltageMv && batteryPercent(voltageMv) <= LOW_BATTERY_PERCENT;
#else
  return false;
#endif
}

#ifndef INKSTACK_FILE_PANEL
class PngSink : public Stream {
 public:
  PngSink(uint8_t *buffer, size_t capacity) : buffer(buffer), capacity(capacity) {}
  using Print::write;
  int available() override { return 0; }
  int read() override { return -1; }
  int peek() override { return -1; }
  void flush() override {}
  size_t write(uint8_t byte) override { return write(&byte, 1); }

  size_t write(const uint8_t *data, size_t length) override {
    if (length > capacity - received) return 0;
    memcpy(buffer + received, data, length);
    received += length;
    return length;
  }

  bool complete(int copied) const {
    return copied >= 0 && static_cast<size_t>(copied) == capacity && received == capacity;
  }

 private:
  uint8_t *buffer;
  size_t capacity;
  size_t received = 0;
};
#endif

bool isToken(const String &token) {
  if (token.length() != 43) return false;
  for (const char character : token) {
    if (!isalnum(static_cast<unsigned char>(character)) && character != '-' && character != '_') return false;
  }
  return true;
}

bool hostnameCharacter(char character) {
  return (character >= '0' && character <= '9') ||
         (character >= 'a' && character <= 'z') ||
         (character >= 'A' && character <= 'Z');
}

bool validHostname(const char *value, size_t length) {
  if (!value || length < 1 || length > MAX_HOSTNAME_LENGTH ||
      !hostnameCharacter(value[0]) || !hostnameCharacter(value[length - 1])) return false;
  for (size_t i = 1; i + 1 < length; ++i) {
    if (!hostnameCharacter(value[i]) && value[i] != '-') return false;
  }
  return true;
}

bool readSettings(const JsonDocument &document, Settings &candidate) {
  const JsonVariantConst hostname = document["hostname"];
  if (!hostname.isNull()) {
    const JsonString name = hostname.as<JsonString>();
    if (!validHostname(name.c_str(), name.size())) return false;
    candidate.hostname = name.c_str();
  }
  candidate.server = document["server"] | "";
  candidate.ssid = document["ssid"] | "";
  candidate.password = document["password"] | "";
  candidate.token = document["token"] | "";
  while (candidate.server.endsWith("/")) candidate.server.remove(candidate.server.length() - 1);
  return candidate.server.startsWith("http://") && candidate.server.length() > 7 &&
         candidate.server.length() <= 200 && candidate.server.indexOf('/', 7) < 0 &&
         candidate.server.indexOf('@') < 0 && candidate.server.indexOf('?') < 0 &&
         candidate.server.indexOf('#') < 0 && candidate.server.indexOf(' ') < 0 &&
         !candidate.ssid.isEmpty() && candidate.ssid.length() <= 32 &&
         candidate.password.length() <= 64 && isToken(candidate.token);
}

bool validWakeInterval(uint32_t seconds) {
  return seconds >= 60 && seconds <= 30UL * 24 * 60 * 60 && seconds % 60 == 0;
}

void updateWakeInterval(uint32_t seconds) {
  if (validWakeInterval(seconds) && seconds != wakeIntervalSeconds) {
    if (storage.putUInt("wake-seconds", seconds) == sizeof(uint32_t)) wakeIntervalSeconds = seconds;
  }
}

bool storeConfig(const JsonDocument &document) {
  if (document.overflowed()) return false;
  const size_t length = measureJson(document);
  String json;
  // Preserve the last bootable configuration if the full JSON will not fit.
  return json.reserve(length) && serializeJson(document, json) == length &&
         storage.putString("config", json.c_str()) == length;
}

void saveRequestedHostname(const JsonDocument &assignments) {
  const JsonString name = assignments["hostname"].as<JsonString>();
  if (!validHostname(name.c_str(), name.size()) || settings.hostname == name.c_str()) return;

  JsonDocument config;
  if (deserializeJson(config, storage.getString("config"))) return;
  config["hostname"] = name.c_str();
  if (storeConfig(config)) {
    settings.hostname = name.c_str();
    Serial.println("Hostname saved for the next Wi-Fi connection.");
  } else {
    Serial.println("Could not save hostname. Inkstack can retry at check-in.");
  }
}

void connectWifi() {
  char defaultHostname[sizeof("inkstack-123456")];
  snprintf(defaultHostname, sizeof(defaultHostname), "inkstack-%06lx",
           static_cast<unsigned long>((ESP.getEfuseMac() >> 24) & 0xffffff));
  if (!WiFi.setHostname(settings.hostname.isEmpty() ? defaultHostname : settings.hostname.c_str())) {
    Serial.println("Could not set the Wi-Fi hostname.");
  }
  WiFi.mode(WIFI_STA);
  WiFi.begin(settings.ssid.c_str(), settings.password.c_str());
  wifiAttemptStarted = millis();
  attemptedUpdate = false;
}

void configureFromUsb(const String &json) {
  JsonDocument supplied;
  Settings candidate;
  if (deserializeJson(supplied, json) || !readSettings(supplied, candidate)) {
    Serial.println("INKSTACK_CONFIG_ERROR");
    Serial.println("Invalid setup JSON. Check the server, Wi-Fi, token and optional hostname.");
    return;
  }
  if (candidate.hostname.isEmpty() && !settings.hostname.isEmpty()) {
    candidate.hostname = settings.hostname;
    supplied["hostname"] = candidate.hostname;
  }
  if (!storeConfig(supplied)) {
    Serial.println("INKSTACK_CONFIG_ERROR");
    Serial.println("Could not save configuration.");
    return;
  }
  updateWakeInterval(supplied["wakeIntervalSeconds"] | uint32_t{0});
  usbWindowLength = 0;
  settings = candidate;
  configured = true;
  for (auto &report : reports) report = {};
  forgetDisplayedImages();
  // Turn off the previous station before applying a new DHCP hostname.
  WiFi.mode(WIFI_OFF);
  connectWifi();
  Serial.println("INKSTACK_SAVED");
  Serial.println("Configuration saved. Connecting to Wi-Fi.");
}

void readUsb() {
  while (Serial.available()) {
    const int byte = Serial.read();
    if (byte == '\n') {
      if (oversized) Serial.println("Setup line too long.");
      else if (command == "INKSTACK_HELLO") {
        usbWindowStarted = millis();
        usbWindowLength = USB_SETUP_WINDOW_MS;
        Serial.printf("INKSTACK_READY %s\n", BOARD_ID);
      }
      else if (!command.isEmpty()) configureFromUsb(command);
      command = "";
      oversized = false;
    } else if (byte >= 0 && byte != '\r' && !oversized) {
      if (command.length() < MAX_COMMAND) command += static_cast<char>(byte);
      else oversized = true;
    }
  }
}

bool beginRequest(HTTPClient &http, WiFiClient &client, const String &path) {
  if (!http.begin(client, settings.server + path)) return false;
  http.setConnectTimeout(5000);
  http.setTimeout(5000);
  http.addHeader("Authorization", String("Bearer ") + settings.token);
  return true;
}

const char *downloadImage(size_t output, const String &screenId, const String &path) {
  const DisplayedImage previous = displayedImages[output];
  displayedImages[output] = {};
  WiFiClient client;
  HTTPClient http;
  if (!beginRequest(http, client, path)) return "failed";
  const char *headers[] = { "ETag" };
  http.collectHeaders(headers, 1);
  // The icon is baked into the panel update, so reevaluate its state before
  // reusing an unchanged image.
  const bool cached = screenId == previous.screenId && previous.etag[0] &&
                      shouldShowBatteryWarning() == previous.lowBattery;
  if (cached) http.addHeader("If-None-Match", previous.etag);
  const int status = http.GET();
  const int expected = http.getSize();
  const String etag = http.header("ETag");
  if (status != HTTP_CODE_OK || expected < 1 || expected > static_cast<int>(MAX_IMAGE_BYTES)) {
    http.end();
    if (status == HTTP_CODE_NOT_MODIFIED && cached) {
      displayedImages[output] = previous;
      return "displayed";
    }
    return status == HTTP_CODE_NOT_FOUND ? "unavailable" : "failed";
  }

#ifdef INKSTACK_FILE_PANEL
  // Reuse one bounded scratch file rather than buffering two images in RAM.
  static const bool mounted = LittleFS.begin(true, "/littlefs", 4, "inktmp");
  if (!mounted) {
    http.end();
    return "display_failed";
  }
  auto file = LittleFS.open(IMAGE_FILE, FILE_WRITE);
  if (!file) {
    http.end();
    return "display_failed";
  }
  const int copied = http.writeToStream(&file);
  file.close();
  http.end();
  const bool lowBattery = copied == expected && shouldShowBatteryWarning();
  const bool refreshed = copied == expected && refreshPanelFile(IMAGE_FILE, output, lowBattery);
  LittleFS.remove(IMAGE_FILE);
  if (copied != expected) return "failed";
  if (!refreshed) return "display_failed";
#else
  std::unique_ptr<uint8_t, decltype(&free)> png(
      static_cast<uint8_t *>(heap_caps_malloc(expected, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT)), free);
  if (!png && !psramFound()) png.reset(static_cast<uint8_t *>(malloc(expected)));
  if (!png) {
    http.end();
    Serial.println("Could not allocate display image buffer.");
    return "display_failed";
  }
  PngSink sink(png.get(), expected);
  const int copied = http.writeToStream(&sink);
  http.end();
  if (!sink.complete(copied)) return "failed";
  const bool lowBattery = shouldShowBatteryWarning();
  if (!refreshPanel(png.get(), copied, lowBattery)) return "display_failed";
#endif

  auto &displayed = displayedImages[output];
  if (etag.length() == sizeof(displayed.etag) - 1 && etag[0] == '"' && etag[65] == '"') {
    screenId.toCharArray(displayed.screenId, sizeof(displayed.screenId));
    etag.toCharArray(displayed.etag, sizeof(displayed.etag));
    displayed.lowBattery = lowBattery;
  }
  return "displayed";
}

bool fetchAssignments(JsonDocument &assignments, uint32_t sleepSeconds) {
  WiFiClient client;
  HTTPClient http;
  if (!beginRequest(http, client, "/api/firmware/v1/check-in")) return false;
  http.addHeader("Content-Type", "application/json");

  JsonDocument checkIn;
  checkIn["boardId"] = BOARD_ID;
  checkIn["firmwareVersion"] = FIRMWARE_VERSION;
  const char *hostname = WiFi.STA.getHostname();
  if (hostname && validHostname(hostname, strlen(hostname))) checkIn["hostname"] = hostname;
  checkIn["wifiRssi"] = WiFi.RSSI();
  if (sleepSeconds) {
    checkIn["sleepSeconds"] = sleepSeconds;
#ifdef INKSTACK_HAS_BATTERY_ADC
#ifdef INKSTACK_BATTERY_ADC_RIPPLE_CHECK
    const uint16_t voltageMv = readBatteryMv(checkIn["batteryDiagnostics"].to<JsonObject>());
#else
    const uint16_t voltageMv = readBatteryMv();
#endif
    if (voltageMv) {
      checkIn["batteryMv"] = voltageMv;
      checkIn["batteryPercent"] = batteryPercent(voltageMv);
    }
#endif
  }
  checkIn["uptimeSeconds"] = millis() / 1000;
  JsonArray results = checkIn["results"].to<JsonArray>();
  for (size_t i = 0; i < OUTPUT_COUNT; ++i) {
    if (!reports[i].status) continue;
    JsonObject report = results.add<JsonObject>();
    report["outputId"] = BOARD_OUTPUTS[i];
    report["screenId"] = reports[i].screenId;
    const bool displayed = strcmp(reports[i].status, "displayed") == 0;
    const bool displayFailed = strcmp(reports[i].status, "display_failed") == 0;
    report["status"] = displayed ? "received" : displayFailed ? "failed" : reports[i].status;
    if (displayed || displayFailed) report["displayStatus"] = displayed ? "displayed" : "failed";
  }

  String body;
  serializeJson(checkIn, body);
  const int status = http.POST(body);
  const int length = http.getSize();
  if (status != HTTP_CODE_OK || length < 1 || length > 4096) {
    Serial.printf("Inkstack check-in failed (%d).\n", status);
    http.end();
    return false;
  }

  const String response = http.getString();
  http.end();
  if (response.length() != static_cast<size_t>(length) ||
      deserializeJson(assignments, response) || !assignments["outputs"].is<JsonArray>()) {
    Serial.println("Inkstack returned an invalid screen assignment.");
    return false;
  }
  // Keep the current connection for image delivery and the sleep report.
  saveRequestedHostname(assignments);
  return true;
}

void checkIn() {
  JsonDocument assignments;
  if (!fetchAssignments(assignments, 0)) return;
  updateWakeInterval(assignments["wakeIntervalSeconds"] | uint32_t{0});

  Serial.println("Inkstack check-in accepted.");
  for (size_t i = 0; i < OUTPUT_COUNT; ++i) {
    reports[i] = {};
    for (const JsonObject output : assignments["outputs"].as<JsonArray>()) {
      if (strcmp(output["id"] | "", BOARD_OUTPUTS[i]) != 0) continue;
      const String screenId = output["screen"]["id"] | "";
      const String imagePath = output["screen"]["imagePath"] | "";
      const String expectedPath = String("/api/firmware/v1/outputs/") + BOARD_OUTPUTS[i] + "/" + screenId + ".png";
      if (screenId.length() == 36 && imagePath == expectedPath) {
        const bool compatible = output["screen"]["width"] == PANEL_WIDTH && output["screen"]["height"] == PANEL_HEIGHT;
        reports[i] = { screenId, compatible ? downloadImage(i, screenId, imagePath) : "display_failed" };
        Serial.printf("%s image: %s\n", BOARD_OUTPUTS[i], reports[i].status);
      }
      break;
    }
    if (!reports[i].status || strcmp(reports[i].status, "display_failed") == 0) displayedImages[i] = {};
  }
}

}  // namespace

void setup() {
  Serial.begin(115200);
  command.reserve(MAX_COMMAND);
  if (esp_reset_reason() != ESP_RST_DEEPSLEEP || esp_sleep_get_wakeup_cause() != ESP_SLEEP_WAKEUP_TIMER) {
    forgetDisplayedImages();
  }
  if (!storage.begin("inkstack")) {
    Serial.println("Could not open configuration storage.");
    return;
  }
  JsonDocument config;
  configured = !deserializeJson(config, storage.getString("config")) && readSettings(config, settings);
  const uint32_t savedWakeInterval = storage.getUInt("wake-seconds", DEFAULT_WAKE_SECONDS);
  if (validWakeInterval(savedWakeInterval)) wakeIntervalSeconds = savedWakeInterval;
  if (configured) {
    if (esp_sleep_get_wakeup_cause() == ESP_SLEEP_WAKEUP_UNDEFINED) {
      usbWindowStarted = millis();
      usbWindowLength = RESET_USB_GRACE_MS;
    }
    connectWifi();
  }
}

void loop() {
  readUsb();
  if (configured && millis() - usbWindowStarted >= usbWindowLength) {
    if (!attemptedUpdate && WiFi.status() == WL_CONNECTED) {
      checkIn();
      attemptedUpdate = true;
    }
    if (attemptedUpdate || millis() - wifiAttemptStarted >= WIFI_CONNECT_TIMEOUT_MS) {
      const uint64_t sleepMicros = static_cast<uint64_t>(wakeIntervalSeconds) * 1000000;
      if (esp_sleep_enable_timer_wakeup(sleepMicros) == ESP_OK) {
        if (attemptedUpdate && WiFi.status() == WL_CONNECTED) {
          JsonDocument response;
          fetchAssignments(response, wakeIntervalSeconds);
        }
        Serial.flush();
        WiFi.mode(WIFI_OFF);
        esp_deep_sleep_start();
      }
      Serial.println("Could not set a wake timer.");
      delay(1000);
    }
  }
  delay(10);
}
