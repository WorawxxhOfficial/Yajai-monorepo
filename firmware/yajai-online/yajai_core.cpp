#include "yajai_core.h"

#include <stdio.h>
#include <string.h>

namespace yj {

const char* const ROUND_KEYS[ROUNDS] = {"morning", "noon", "evening", "bedtime"};

int roundFromKey(const char* key) {
  for (int i = 0; i < ROUNDS; i++) {
    if (key && strcmp(key, ROUND_KEYS[i]) == 0) return i;
  }
  return -1;
}

static bool digits(const char* s, int n, int& out) {
  out = 0;
  for (int i = 0; i < n; i++) {
    if (s[i] < '0' || s[i] > '9') return false;
    out = out * 10 + (s[i] - '0');
  }
  return true;
}

bool parseDate(const char* s, Date& out) {
  if (!s || strlen(s) != 10 || s[4] != '-' || s[7] != '-') return false;
  Date d;
  if (!digits(s, 4, d.y) || !digits(s + 5, 2, d.m) || !digits(s + 8, 2, d.d)) return false;
  if (d.m < 1 || d.m > 12 || d.d < 1 || d.d > 31) return false;
  out = d;
  return true;
}

// fixed-width digits; values out of range wrap, which cannot happen for dates the device uses
static void putDigits(char* at, unsigned value, int width) {
  for (int i = width - 1; i >= 0; i--) {
    at[i] = static_cast<char>('0' + value % 10);
    value /= 10;
  }
}

void formatDate(const Date& d, char out[11]) {
  putDigits(out, static_cast<unsigned>(d.y), 4);
  out[4] = '-';
  putDigits(out + 5, static_cast<unsigned>(d.m), 2);
  out[7] = '-';
  putDigits(out + 8, static_cast<unsigned>(d.d), 2);
  out[10] = '\0';
}

// Howard Hinnant's civil-date algorithms (proleptic Gregorian)
long daysFromCivil(const Date& date) {
  long y = date.y - (date.m <= 2 ? 1 : 0);
  long era = (y >= 0 ? y : y - 399) / 400;
  long yoe = y - era * 400;
  long mp = (date.m + 9) % 12;
  long doy = (153 * mp + 2) / 5 + date.d - 1;
  long doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return era * 146097 + doe - 719468;
}

Date civilFromDays(long z) {
  z += 719468;
  long era = (z >= 0 ? z : z - 146096) / 146097;
  long doe = z - era * 146097;
  long yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  long doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  long mp = (5 * doy + 2) / 153;
  Date d;
  d.d = static_cast<int>(doy - (153 * mp + 2) / 5 + 1);
  d.m = static_cast<int>(mp < 10 ? mp + 3 : mp - 9);
  d.y = static_cast<int>(yoe + era * 400 + (d.m <= 2 ? 1 : 0));
  return d;
}

long daysBetween(const Date& from, const Date& to) { return daysFromCivil(to) - daysFromCivil(from); }

int slotOfRound(const Date& cycleStart, const Date& date, int round) {
  long day = daysBetween(cycleStart, date);
  if (day < 0 || day >= SLOTS / ROUNDS || round < 0 || round >= ROUNDS) return 0;
  return static_cast<int>(day * ROUNDS + round + 1);
}

long stepsAt(int position) { return (position * STEPS_PER_TURN * 2 + POSITIONS) / (2 * POSITIONS); }

int slotsPassed(int from, int to, const uint8_t pills[SLOTS], uint32_t doneMask, int out[SLOTS]) {
  int n = 0;
  if (from == to) return 0;  // the plate already stands there: that slot dropped when it arrived
  for (int p = nextPosition(from); p != to; p = nextPosition(p)) {
    if (p == 0 || pills[p - 1] == 0 || ((doneMask >> (p - 1)) & 1u)) continue;
    out[n++] = p;
  }
  return n;
}

int parseClock(const char* s) {
  int h = 0, m = 0;
  if (!s || strlen(s) != 5 || s[2] != ':' || !digits(s, 2, h) || !digits(s + 3, 2, m) || h > 23 || m > 59) return -1;
  return h * 60 + m;
}

static long floorDiv(int64_t a, long b) { return static_cast<long>(a >= 0 ? a / b : -((-a + b - 1) / b)); }

Date bangkokDate(int64_t epochS) { return civilFromDays(floorDiv(epochS + BANGKOK_OFFSET_S, 86400)); }

int bangkokMinute(int64_t epochS) {
  int64_t local = epochS + BANGKOK_OFFSET_S;
  return static_cast<int>((local - static_cast<int64_t>(floorDiv(local, 86400)) * 86400) / 60);
}

int64_t bangkokEpoch(const Date& date, int minuteOfDay) {
  return static_cast<int64_t>(daysFromCivil(date)) * 86400 + minuteOfDay * 60 - BANGKOK_OFFSET_S;
}

bool inNight(int minute, int start, int end) {
  if (start == end) return false;
  return start < end ? (minute >= start && minute < end) : (minute >= start || minute < end);
}

Phase roundPhase(int64_t startS, int closeAfterMin, int64_t nowS) {
  if (nowS < startS) return Phase::Upcoming;
  return nowS < startS + static_cast<int64_t>(closeAfterMin) * 60 ? Phase::Open : Phase::Closed;
}

bool soundDue(int64_t startS, int64_t nowS, int repeatAfterMin, int silenceAfterMin, bool night, int64_t snoozedUntilS) {
  if (nowS < startS || nowS < snoozedUntilS) return false;
  int64_t sinceMin = (nowS - startS) / 60;
  if (sinceMin >= silenceAfterMin) return false;
  if (sinceMin == 0) return true;
  return !night && sinceMin == repeatAfterMin;
}

// ---------------------------------------------------------------- JSON

const char* eventTypeName(EventType t) {
  switch (t) {
    case EventType::RoundAlert: return "round_alert";
    case EventType::Dispensed: return "dispensed";
    case EventType::TrayPicked: return "tray_picked";
    case EventType::TrayTimeout: return "tray_timeout";
    case EventType::Snoozed: return "snoozed";
    case EventType::SkippedToBin: return "skipped_to_bin";
    case EventType::RefillSlotReady: return "refill_slot_ready";
    case EventType::PairConfirmed: return "pair_confirmed";
    case EventType::Homed: return "homed";
    case EventType::Error: return "error";
  }
  return "error";
}

void formatInstant(int64_t epochS, char out[32]) {
  long day = floorDiv(epochS, 86400);
  formatDate(civilFromDays(day), out);
  unsigned sec = static_cast<unsigned>(epochS - static_cast<int64_t>(day) * 86400);  // 0..86399
  out[10] = 'T';
  putDigits(out + 11, sec / 3600, 2);
  out[13] = ':';
  putDigits(out + 14, (sec / 60) % 60, 2);
  out[16] = ':';
  putDigits(out + 17, sec % 60, 2);
  memcpy(out + 19, ".000Z", 6);
}

bool parseInstant(const char* s, int64_t& out) {
  if (!s || strlen(s) < 20 || s[10] != 'T' || s[13] != ':' || s[16] != ':') return false;
  char day[11];
  memcpy(day, s, 10);
  day[10] = '\0';
  Date d;
  int h = 0, m = 0, sec = 0;
  if (!parseDate(day, d) || !digits(s + 11, 2, h) || !digits(s + 14, 2, m) || !digits(s + 17, 2, sec)) return false;
  const char* zone = s + 19;
  if (*zone == '.') {
    zone++;
    while (*zone >= '0' && *zone <= '9') zone++;
  }
  int offsetMin = 0;
  if (*zone == '+' || *zone == '-') {
    int oh = 0, om = 0;
    if (strlen(zone) != 6 || zone[3] != ':' || !digits(zone + 1, 2, oh) || !digits(zone + 4, 2, om)) return false;
    offsetMin = (oh * 60 + om) * (*zone == '-' ? -1 : 1);
  } else if (strcmp(zone, "Z") != 0) {
    return false;
  }
  out = static_cast<int64_t>(daysFromCivil(d)) * 86400 + h * 3600 + m * 60 + sec - offsetMin * 60;
  return true;
}

int jsonEscape(const char* in, char* out, size_t cap) {
  size_t n = 0;
  for (const char* p = in; *p; p++) {
    char c = *p;
    char esc[7] = {0};
    if (c == '"' || c == '\\') { esc[0] = '\\'; esc[1] = c; }
    else if (static_cast<unsigned char>(c) < 0x20) snprintf(esc, sizeof esc, "\\u%04x", c);
    else esc[0] = c;
    size_t len = strlen(esc);
    if (n + len >= cap) return -1;
    memcpy(out + n, esc, len);
    n += len;
  }
  out[n] = '\0';
  return static_cast<int>(n);
}

static int fits(int written, size_t cap) { return written < 0 || static_cast<size_t>(written) >= cap ? -1 : written; }

static int encodePayload(const Event& e, char* out, size_t cap) {
  char date[11];
  formatDate(e.date, date);
  const char* round = ROUND_KEYS[e.round % ROUNDS];
  switch (e.type) {
    case EventType::RoundAlert:
    case EventType::TrayPicked:
    case EventType::TrayTimeout:
      return fits(snprintf(out, cap, "{\"date\":\"%s\",\"round\":\"%s\"}", date, round), cap);
    case EventType::Dispensed:
      return fits(snprintf(out, cap, "{\"date\":\"%s\",\"round\":\"%s\",\"slot\":%u,\"byButton\":%s}", date, round, e.slot,
                           e.byButton ? "true" : "false"), cap);
    case EventType::Snoozed:
      return fits(snprintf(out, cap, "{\"date\":\"%s\",\"round\":\"%s\",\"minutes\":%u}", date, round, e.minutes), cap);
    case EventType::SkippedToBin:
    case EventType::RefillSlotReady:
      return fits(snprintf(out, cap, "{\"slot\":%u}", e.slot), cap);
    case EventType::PairConfirmed: {
      char id[80];
      if (jsonEscape(e.text, id, sizeof id) < 0) return -1;
      return fits(snprintf(out, cap, "{\"pairingId\":\"%s\"}", id), cap);
    }
    case EventType::Homed:
      return fits(snprintf(out, cap, "{}"), cap);
    case EventType::Error: {
      char code[80];
      if (jsonEscape(e.text, code, sizeof code) < 0) return -1;
      return fits(snprintf(out, cap, "{\"code\":\"%s\",\"message\":\"%s\"}", code, code), cap);
    }
  }
  return -1;
}

int encodeEvent(const Event& e, char* out, size_t cap) {
  char payload[160];
  if (encodePayload(e, payload, sizeof payload) < 0) return -1;
  char boot[40];
  if (jsonEscape(e.bootId, boot, sizeof boot) < 0) return -1;
  char at[32];
  formatInstant(e.atS, at);
  return fits(snprintf(out, cap, "{\"bootId\":\"%s\",\"seq\":%lu,\"at\":\"%s\",\"type\":\"%s\",\"payload\":%s}", boot,
                       static_cast<unsigned long>(e.seq), at, eventTypeName(e.type), payload), cap);
}

int encodeStatus(const char* fw, int slot, bool trayHasPills, int rssi, uint32_t uptimeS, uint32_t configVersion, char* out, size_t cap) {
  char fwEsc[80];
  if (jsonEscape(fw, fwEsc, sizeof fwEsc) < 0) return -1;
  if (rssi > 0) rssi = 0;
  if (rssi < -127) rssi = -127;
  return fits(snprintf(out, cap, "{\"fw\":\"%s\",\"slot\":%d,\"trayHasPills\":%s,\"rssi\":%d,\"uptime\":%lu,\"configVersion\":%lu}", fwEsc,
                       slot, trayHasPills ? "true" : "false", rssi, static_cast<unsigned long>(uptimeS),
                       static_cast<unsigned long>(configVersion)), cap);
}

}  // namespace yj
