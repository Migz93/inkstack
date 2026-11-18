#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <WiFi.h>

#include "BoardProfile.h"

namespace {

constexpr char FIRMWARE_VERSION[] = "0.2.0-setup";
constexpr uint32_t CHECK_IN_INTERVAL_MS = 30000;
constexpr uint32_t WIFI_RETRY_INTERVAL_MS = 15000;
constexpr size_t MAX_COMMAND = 1024;
constexpr size_t MAX_IMAGE_BYTES = 8 * 1024 * 1024;
constexpr size_t OUTPUT_COUNT = sizeof(BOARD_OUTPUTS) / sizeof(BOARD_OUTPUTS[0]);

struct Settings {
  String server;
  String ssid;
  String password;
  String token;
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
uint32_t lastAttempt = 0;
uint32_t lastReconnect = 0;

class PngSink : public Stream {
 public:
  using Print::write;
  int available() override { return 0; }
  int read() override { return -1; }
  int peek() override { return -1; }
  void flush() override {}
  size_t write(uint8_t byte) override { return write(&byte, 1); }

  size_t write(const uint8_t *data, size_t length) override {
    if (length > MAX_IMAGE_BYTES - received) return 0;
    for (size_t i = 0; i < length && received + i < sizeof(header); ++i) {
      header[received + i] = data[i];
    }
    received += length;
    return length;
  }

  bool complete(int copied, int expected) const {
    static constexpr uint8_t PNG_HEADER[] = { 137, 80, 78, 71, 13, 10, 26, 10 };
    return copied >= 0 && static_cast<size_t>(copied) == received &&
           received > sizeof(header) && (expected < 0 || copied == expected) &&
           memcmp(header, PNG_HEADER, sizeof(PNG_HEADER)) == 0;
  }

 private:
  uint8_t header[8] = {};
  size_t received = 0;
};

bool isToken(const String &token) {
  if (token.length() != 43) return false;
  for (const char character : token) {
    if (!isalnum(static_cast<unsigned char>(character)) && character != '-' && character != '_') return false;
  }
  return true;
}

bool readSettings(const String &json, Settings &candidate) {
  JsonDocument document;
  if (deserializeJson(document, json)) return false;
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

void connectWifi() {
  WiFi.mode(WIFI_STA);
  WiFi.begin(settings.ssid.c_str(), settings.password.c_str());
  lastReconnect = millis();
  lastAttempt = millis() - CHECK_IN_INTERVAL_MS;
}

void configureFromUsb(const String &json) {
  Settings candidate;
  if (!readSettings(json, candidate)) {
    Serial.println("INKSTACK_CONFIG_ERROR");
    Serial.println("Invalid setup JSON. Expected server, ssid, password and token.");
    return;
  }
  if (storage.putString("config", json) == 0) {
    Serial.println("INKSTACK_CONFIG_ERROR");
    Serial.println("Could not save configuration.");
    return;
  }
  settings = candidate;
  configured = true;
  for (auto &report : reports) report = {};
  WiFi.disconnect();
  connectWifi();
  Serial.println("INKSTACK_SAVED");
  Serial.println("Configuration saved. Connecting to Wi-Fi.");
}

void readUsb() {
  while (Serial.available()) {
    const int byte = Serial.read();
    if (byte == '\n') {
      if (oversized) Serial.println("Setup line too long.");
      else if (command == "INKSTACK_HELLO") Serial.printf("INKSTACK_READY %s\n", BOARD_ID);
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

const char *downloadImage(const String &path) {
  WiFiClient client;
  HTTPClient http;
  if (!beginRequest(http, client, path)) return "failed";
  const int status = http.GET();
  const int expected = http.getSize();
  const char *result = "failed";

  if (status == HTTP_CODE_NOT_FOUND) {
    result = "unavailable";
  } else if (status == HTTP_CODE_OK && expected <= static_cast<int>(MAX_IMAGE_BYTES)) {
    PngSink sink;
    const int copied = http.writeToStream(&sink);
    if (sink.complete(copied, expected)) result = "received";
  }
  http.end();
  return result;
}

bool fetchAssignments(JsonDocument &assignments) {
  WiFiClient client;
  HTTPClient http;
  if (!beginRequest(http, client, "/api/firmware/v1/check-in")) return false;
  http.addHeader("Content-Type", "application/json");

  JsonDocument checkIn;
  checkIn["boardId"] = BOARD_ID;
  checkIn["firmwareVersion"] = FIRMWARE_VERSION;
  checkIn["wifiRssi"] = WiFi.RSSI();
  checkIn["uptimeSeconds"] = millis() / 1000;
  JsonArray results = checkIn["results"].to<JsonArray>();
  for (size_t i = 0; i < OUTPUT_COUNT; ++i) {
    if (!reports[i].status) continue;
    JsonObject report = results.add<JsonObject>();
    report["outputId"] = BOARD_OUTPUTS[i];
    report["screenId"] = reports[i].screenId;
    report["status"] = reports[i].status;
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
  return true;
}

void checkIn() {
  JsonDocument assignments;
  if (!fetchAssignments(assignments)) return;

  Serial.println("Inkstack check-in accepted.");
  for (size_t i = 0; i < OUTPUT_COUNT; ++i) {
    reports[i] = {};
    for (const JsonObject output : assignments["outputs"].as<JsonArray>()) {
      if (strcmp(output["id"] | "", BOARD_OUTPUTS[i]) != 0) continue;
      const String screenId = output["screen"]["id"] | "";
      const String imagePath = output["screen"]["imagePath"] | "";
      const String expectedPath = String("/api/firmware/v1/outputs/") + BOARD_OUTPUTS[i] + "/" + screenId + ".png";
      if (screenId.length() == 36 && imagePath == expectedPath) {
        reports[i] = { screenId, downloadImage(imagePath) };
        Serial.printf("%s PNG: %s\n", BOARD_OUTPUTS[i], reports[i].status);
      }
      break;
    }
  }
}

}  // namespace

void setup() {
  Serial.begin(115200);
  command.reserve(MAX_COMMAND);
  if (!storage.begin("inkstack")) {
    Serial.println("Could not open configuration storage.");
    return;
  }
  configured = readSettings(storage.getString("config"), settings);
  if (configured) connectWifi();
}

void loop() {
  readUsb();
  if (configured && WiFi.status() == WL_CONNECTED) {
    if (millis() - lastAttempt >= CHECK_IN_INTERVAL_MS) {
      lastAttempt = millis();
      checkIn();
    }
  } else if (configured && millis() - lastReconnect >= WIFI_RETRY_INTERVAL_MS) {
    lastReconnect = millis();
    WiFi.reconnect();
  }
  delay(10);
}
