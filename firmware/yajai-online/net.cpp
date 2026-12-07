#include "net.h"

// serverTime is epoch milliseconds: needs 64-bit integers
#define ARDUINOJSON_USE_LONG_LONG 1
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <WiFiManager.h>
#include <string.h>
#include <sys/time.h>

#include "config.h"
#include "hardware.h"
#include "root_ca.h"
#include "secrets.h"
#include "shared.h"
#include "store.h"

namespace net {
namespace {

constexpr const char* AUTH = "Device " DEVICE_ID ":" DEVICE_SECRET;
constexpr uint32_t OFFLINE_AFTER_MS = 3 * 60 * 1000;  // the server shows a device offline after 3 minutes too
constexpr uint32_t HTTP_TIMEOUT_MS = 15000;
constexpr size_t MAX_ACKS = 20;

WiFiManager wm;
WiFiClientSecure tls;
WiFiClient plain;
const bool USE_TLS = strncmp(SERVER_URL, "https://", 8) == 0;
char apName[32];

uint32_t lastOkMs = 0;
uint32_t lastStatusMs = 0;
bool statusSent = false;
bool needConfig = true;
Ack acks[MAX_ACKS];
size_t ackCount = 0;

// One request to the server. Answers the HTTP status (negative = no answer) and fills `out` with the body.
int request(const char* method, const char* path, const char* body, String& out, uint32_t timeoutMs) {
  HTTPClient http;
  String url = String(SERVER_URL) + path;
  bool ok = USE_TLS ? http.begin(tls, url) : http.begin(plain, url);
  if (!ok) return -1;
  http.setTimeout(timeoutMs);
  http.addHeader("Authorization", AUTH);
  if (body != nullptr) http.addHeader("Content-Type", "application/json");
  int code = http.sendRequest(method, reinterpret_cast<uint8_t*>(const_cast<char*>(body ? body : "")), body ? strlen(body) : 0);
  if (code > 0) out = http.getString();
  http.end();
  if (code > 0 && code < 500) lastOkMs = millis();
  if (code <= 0 || code >= 400) log_w("%s %s answered %d", method, path, code);
  return code;
}

void setClock(int64_t serverMs) {
  int64_t diff = serverMs / 1000 - nowS();
  if (diff > 2 || diff < -2) {
    timeval tv{static_cast<time_t>(serverMs / 1000), static_cast<suseconds_t>((serverMs % 1000) * 1000)};
    settimeofday(&tv, nullptr);
  }
}

bool readRound(JsonVariantConst v, int& round) {
  round = v.is<const char*>() ? yj::roundFromKey(v.as<const char*>()) : -1;
  return round >= 0;
}

bool readDate(JsonVariantConst v, yj::Date& d) { return v.is<const char*>() && yj::parseDate(v.as<const char*>(), d); }

bool readClock(JsonVariantConst v, int& minutes) {
  minutes = v.is<const char*>() ? yj::parseClock(v.as<const char*>()) : -1;
  return minutes >= 0;
}

// GET /config answer → DeviceConfig. Every field is checked; a malformed answer changes nothing.
bool parseConfig(const String& body, DeviceConfig& c, int64_t& serverMs) {
  JsonDocument parsed;
  if (deserializeJson(parsed, body)) return false;
  JsonObjectConst doc = parsed.as<JsonObjectConst>();
  if (!doc["configVersion"].is<uint32_t>() || !doc["serverTime"].is<int64_t>()) return false;
  c.version = doc["configVersion"].as<uint32_t>();
  serverMs = doc["serverTime"].as<int64_t>();
  for (int r = 0; r < yj::ROUNDS; r++) {
    if (!readClock(doc["schedule"][yj::ROUND_KEYS[r]], c.schedule[r])) return false;
    JsonVariantConst close = doc["closeAfterMinutes"][yj::ROUND_KEYS[r]];
    if (!close.is<int>()) return false;
    c.closeAfter[r] = close.as<int>();
  }
  c.hasCycle = !doc["cycleStartDate"].isNull();
  if (c.hasCycle && !readDate(doc["cycleStartDate"], c.cycleStart)) return false;
  JsonArrayConst slots = doc["slots"].as<JsonArrayConst>();
  if (slots.size() != yj::SLOTS) return false;
  for (int i = 0; i < yj::SLOTS; i++) {
    int n = slots[i].is<int>() ? slots[i].as<int>() : -1;
    if (n < 0 || n > 8) return false;
    c.slots[i] = static_cast<uint8_t>(n);
  }
  if (!readClock(doc["night"]["start"], c.nightStart) || !readClock(doc["night"]["end"], c.nightEnd)) return false;
  if (!doc["repeatAfterMinutes"].is<int>() || !doc["silenceAfterMinutes"].is<int>()) return false;
  c.repeatAfter = doc["repeatAfterMinutes"].as<int>();
  c.silenceAfter = doc["silenceAfterMinutes"].as<int>();
  c.valid = true;
  return true;
}

bool fetchConfig() {
  String body;
  if (request("GET", "/device/v1/config", nullptr, body, HTTP_TIMEOUT_MS) != 200) return false;
  DeviceConfig c;
  int64_t serverMs = 0;
  if (!parseConfig(body, c, serverMs)) {
    log_e("config answer did not parse");
    return false;
  }
  setClock(serverMs);
  store.setConfig(c);
  needConfig = false;
  return true;
}

bool sendStatus() {
  char body[200];
  DeviceConfig c = store.config();
  int len = yj::encodeStatus(FW_VERSION, store.position(), hw::trayHasPills(), WiFi.RSSI(), millis() / 1000, c.version, body, sizeof body);
  if (len < 0) return false;
  String out;
  if (request("POST", "/device/v1/status", body, out, HTTP_TIMEOUT_MS) != 200) return false;
  lastStatusMs = millis();
  statusSent = true;
  JsonDocument doc;
  if (deserializeJson(doc, out)) return false;
  if (doc["serverTime"].is<int64_t>()) setClock(doc["serverTime"].as<int64_t>());
  if (doc["refetchConfig"].as<bool>()) needConfig = true;
  return true;
}

// Up to 50 queued events in one batch, oldest first; dropped from NVS only once the server stored them.
bool sendEvents() {
  static yj::Event batch[EVENTS_PER_BATCH];
  static char body[EVENTS_PER_BATCH * 320 + 32];
  static bool solo = false;  // after a refused batch: find the bad event by sending one at a time
  size_t n = store.peek(batch, solo ? 1 : EVENTS_PER_BATCH);
  if (n == 0) return true;
  size_t len = snprintf(body, sizeof body, "{\"events\":[");
  for (size_t i = 0; i < n; i++) {
    int w = yj::encodeEvent(batch[i], body + len + (i ? 1 : 0), sizeof body - len - 3);
    if (w < 0) {
      // cannot happen with the fixed-size fields; never let one event block the queue
      log_e("event %u does not encode, dropped", static_cast<unsigned>(batch[i].seq));
      store.drop(1);
      return true;
    }
    if (i) body[len] = ',';
    len += w + (i ? 1 : 0);
  }
  snprintf(body + len, sizeof body - len, "]}");
  String out;
  int code = request("POST", "/device/v1/events", body, out, HTTP_TIMEOUT_MS);
  if (code == 200) {
    store.drop(n);
    solo = false;
    return true;
  }
  if (code == 400) {
    // the server refuses a malformed batch whole: send one at a time, and drop the one it refuses on its own
    if (n == 1) {
      log_e("event %u refused by the server, dropped", static_cast<unsigned>(batch[0].seq));
      store.drop(1);
    }
    solo = n > 1;
  }
  return false;
}

bool sendAcks() {
  Ack a;
  while (ackCount < MAX_ACKS && xQueueReceive(shared::ackQueue, &a, 0) == pdTRUE) acks[ackCount++] = a;
  size_t kept = 0;
  for (size_t i = 0; i < ackCount; i++) {
    char reason[100];
    char body[160];
    if (acks[i].ok || yj::jsonEscape(acks[i].reason, reason, sizeof reason) < 0) {
      snprintf(body, sizeof body, acks[i].ok ? "{\"result\":\"ok\"}" : "{\"result\":\"error\",\"reason\":\"device_error\"}");
    } else {
      snprintf(body, sizeof body, "{\"result\":\"error\",\"reason\":\"%s\"}", reason);
    }
    char path[96];
    snprintf(path, sizeof path, "/device/v1/commands/%s/ack", acks[i].id);
    String out;
    int code = request("POST", path, body, out, HTTP_TIMEOUT_MS);
    // 404: the server no longer knows the command (expired); nothing to retry
    if (code != 200 && code != 404) acks[kept++] = acks[i];
  }
  ackCount = kept;
  return kept == 0;
}

bool parseCommand(JsonObjectConst o, Command& c) {
  const char* id = o["id"] | "";
  const char* type = o["type"] | "";
  JsonObjectConst p = o["payload"];
  if (strlen(id) != 36 || p.isNull()) return false;
  snprintf(c.id, sizeof c.id, "%s", id);
  struct { const char* name; CommandType type; } const TYPES[] = {
    {"dispense", CommandType::Dispense}, {"pair_confirm", CommandType::PairConfirm}, {"refill_goto", CommandType::RefillGoto},
    {"refill_end", CommandType::RefillEnd}, {"skip_slot", CommandType::SkipSlot}, {"snooze_until", CommandType::SnoozeUntil},
    {"home", CommandType::Home}, {"test_sound", CommandType::TestSound}, {"reload_config", CommandType::ReloadConfig},
  };
  bool known = false;
  for (const auto& t : TYPES) {
    if (strcmp(type, t.name) == 0) { c.type = t.type; known = true; }
  }
  if (!known) return false;
  switch (c.type) {
    case CommandType::Dispense:
      return readDate(p["date"], c.date) && readRound(p["round"], c.round);
    case CommandType::SnoozeUntil:
      return readDate(p["date"], c.date) && readRound(p["round"], c.round) && p["until"].is<const char*>() &&
             yj::parseInstant(p["until"].as<const char*>(), c.untilS);
    case CommandType::RefillGoto:
    case CommandType::SkipSlot:
      c.slot = p["slot"] | 0;
      return c.slot >= 1 && c.slot <= yj::SLOTS;
    case CommandType::PairConfirm:
      c.seconds = p["seconds"] | 0;
      snprintf(c.pairingId, sizeof c.pairingId, "%s", p["pairingId"] | "");
      return c.seconds > 0 && c.seconds <= 300 && strlen(c.pairingId) == 36;
    default:
      return true;
  }
}

// Long-poll; answers at once when commands wait. Waits only when nothing else is pending.
bool pollCommands() {
  bool busy = store.pending() > 0 || ackCount > 0 || uxQueueMessagesWaiting(shared::ackQueue) > 0;
  char path[48];
  uint16_t wait = busy ? 0 : LONG_POLL_SECONDS;
  snprintf(path, sizeof path, "/device/v1/commands?wait=%u", wait);
  String out;
  if (request("GET", path, nullptr, out, (wait + 10) * 1000UL) != 200) return false;
  JsonDocument doc;
  if (deserializeJson(doc, out)) return false;
  for (JsonVariantConst item : doc["commands"].as<JsonArrayConst>()) {
    JsonObjectConst o = item.as<JsonObjectConst>();
    Command c;
    if (!parseCommand(o, c)) {
      Command bad;
      snprintf(bad.id, sizeof bad.id, "%s", o["id"] | "");
      if (strlen(bad.id) == 36 && ackCount < MAX_ACKS) acks[ackCount++] = ackError(bad, "unsupported_command");
      continue;
    }
    if (c.type == CommandType::ReloadConfig) {
      needConfig = true;
      bool ok = fetchConfig();
      if (ackCount < MAX_ACKS) acks[ackCount++] = ok ? ackOk(c) : ackError(c, "config_fetch_failed");
      continue;
    }
    // the dispenser may be turning the plate; it picks the command up when it is done
    if (xQueueSend(shared::commandQueue, &c, pdMS_TO_TICKS(5000)) != pdTRUE) log_w("command queue full, %s comes again", c.id);
  }
  return true;
}

void handleWifiRequest() {
  auto req = static_cast<WifiRequest>(shared::wifiRequest.exchange(static_cast<uint8_t>(WifiRequest::None)));
  if (req == WifiRequest::Setup && !wm.getConfigPortalActive()) {
    wm.startConfigPortal(apName);
  } else if (req == WifiRequest::Reset) {
    // BRD 11: the 10-second hold forgets Wi-Fi and everything the device learned (unpairing is done in the app)
    wm.resetSettings();
    store.factoryReset();
    delay(500);
    ESP.restart();
  }
  shared::wifiPortalOpen.store(wm.getConfigPortalActive());
}

// One round of work; false when something failed, so the task waits before trying again (rate limit 120/min).
bool serve() {
  bool ok = !needConfig || fetchConfig();
  if (!statusSent || millis() - lastStatusMs >= STATUS_EVERY_MS) ok = sendStatus() && ok;
  ok = sendAcks() && ok;
  ok = sendEvents() && ok;
  return ok && pollCommands();
}

}  // namespace

void begin() {
  snprintf(apName, sizeof apName, "YaJai-Setup-%s", DEVICE_ID + 3);  // "YJ-7Q3K" → YaJai-Setup-7Q3K
  WiFi.mode(WIFI_STA);
  wm.setConfigPortalBlocking(false);
  wm.setConfigPortalTimeout(10 * 60);
  if (USE_TLS) tls.setCACert(ROOT_CA_PEM);  // never setInsecure() (BRD 11)
  // NTP sets the clock; the server's time is the fallback when NTP is blocked
  configTime(0, 0, "pool.ntp.org", "time.google.com");
  wm.autoConnect(apName);
}

void task(void*) {
  for (;;) {
    wm.process();
    handleWifiRequest();
    bool connected = WiFi.status() == WL_CONNECTED && !wm.getConfigPortalActive();
    bool ok = connected && serve();
    shared::online.store(connected && lastOkMs != 0 && millis() - lastOkMs < OFFLINE_AFTER_MS);
    vTaskDelay(pdMS_TO_TICKS(ok ? 50 : connected ? RETRY_AFTER_MS : 1000));
  }
}

}  // namespace net
