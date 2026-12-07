// Pure logic of the YaJai firmware: dates and slots, plate positions, round timing and the JSON the device
// sends. No Arduino calls here, so test/core_test.cpp builds it on a computer and the protocol check
// (services/api/scripts/firmware-check.ts) compares its answers with packages/domain and the contract schemas.
#pragma once
#include <stddef.h>
#include <stdint.h>

namespace yj {

constexpr int ROUNDS = 4;
constexpr int SLOTS = 28;
// 28 slots plus the empty gap that rests over the drop hole (position 0)
constexpr int POSITIONS = SLOTS + 1;
// 28BYJ-48 in full-step mode: 2048 steps per turn, about 70.6 per position (the remainder is kept, not rounded away)
constexpr long STEPS_PER_TURN = 2048;
// Asia/Bangkok has no daylight saving time
constexpr long BANGKOK_OFFSET_S = 7 * 3600;

extern const char* const ROUND_KEYS[ROUNDS];  // morning, noon, evening, bedtime
int roundFromKey(const char* key);             // -1 when unknown

struct Date {
  int y = 1970, m = 1, d = 1;
};
bool parseDate(const char* s, Date& out);  // "YYYY-MM-DD"
void formatDate(const Date& d, char out[11]);
long daysFromCivil(const Date& d);
Date civilFromDays(long days);
long daysBetween(const Date& from, const Date& to);

// Slot n (1..28) is day (n-1)/4 of the cycle, round (n-1)%4. 0 = the round is not in this cycle.
int slotOfRound(const Date& cycleStart, const Date& date, int round);
inline int slotDay(int slot) { return (slot - 1) / ROUNDS; }
inline int slotRound(int slot) { return (slot - 1) % ROUNDS; }
// Absolute stepper position of plate position 0..29 (29 = a full turn back at the gap).
long stepsAt(int position);

// Plate moves. Position p has slot p over the drop hole (0 = the gap). Turning forward walks 0, 1, …, 28, 0;
// every slot that reaches the hole on the way drops its pills, and the servo decides tray or bin.
inline int nextPosition(int p) { return (p + 1) % POSITIONS; }
// Steps from position p to p+1; the remainders add up so a full turn is exactly STEPS_PER_TURN.
inline long stepsToNext(int p) { return stepsAt(p + 1) - stepsAt(p); }
// Slots that still hold pills (pills > 0, bit not set in doneMask) and pass over the hole when the plate turns
// forward from `from` to `to`, both excluded, in order. Dispensing `to` sends these to the bin first.
int slotsPassed(int from, int to, const uint8_t pills[SLOTS], uint32_t doneMask, int out[SLOTS]);
// Refill: the fill window is one position past the hole, so slot n is filled with the plate at n+1 (n = 28 at
// 29, the gap after a full turn). Moving straight from stop to stop (forward to a higher stop, back to a lower one)
// only ever brings the slot being left or empty slots over the hole, never a slot already filled.
constexpr int REFILL_WINDOW_OFFSET = 1;
inline int refillStop(int slot) { return slot + REFILL_WINDOW_OFFSET; }

int parseClock(const char* hhmm);  // "HH:MM" → minutes of the day, -1 when malformed
Date bangkokDate(int64_t epochS);
int bangkokMinute(int64_t epochS);
int64_t bangkokEpoch(const Date& date, int minuteOfDay);
bool inNight(int minuteOfDay, int nightStart, int nightEnd);

enum class Phase : uint8_t { Upcoming, Open, Closed };
// BRD 4.2: a round is open from its start until closeAfter minutes later; the device never dispenses a closed round.
Phase roundPhase(int64_t startS, int closeAfterMin, int64_t nowS);
// The device's own sound steps: at the start and again at repeatAfter, nothing after silenceAfter or while
// snoozed; at night only the start (BRD 4.3). True while a sound step is due (one minute each).
bool soundDue(int64_t startS, int64_t nowS, int repeatAfterMin, int silenceAfterMin, bool night, int64_t snoozedUntilS);

// ---------------------------------------------------------------- JSON sent to the server

enum class EventType : uint8_t {
  RoundAlert, Dispensed, TrayPicked, TrayTimeout, Snoozed, SkippedToBin, RefillSlotReady, PairConfirmed, Homed, Error,
};
const char* eventTypeName(EventType t);

struct Event {
  char bootId[13] = {0};
  uint32_t seq = 0;
  int64_t atS = 0;
  EventType type = EventType::Homed;
  Date date;
  uint8_t round = 0;
  uint8_t slot = 0;
  bool byButton = false;
  uint16_t minutes = 0;
  // pairingId for pair_confirmed, the error code for error
  char text[40] = {0};
};

// "2026-12-07T05:00:00.000Z"
void formatInstant(int64_t epochS, char out[32]);
// ISO instant from the server ("…Z" or "…+07:00", fractions ignored) → epoch seconds; false when malformed
bool parseInstant(const char* s, int64_t& out);
// JSON-escaped copy of `in`; returns the length written, or -1 when it does not fit
int jsonEscape(const char* in, char* out, size_t cap);
// Each returns the length written, or -1 when `cap` is too small.
int encodeEvent(const Event& e, char* out, size_t cap);
int encodeStatus(const char* fw, int slot, bool trayHasPills, int rssi, uint32_t uptimeS, uint32_t configVersion, char* out, size_t cap);

}  // namespace yj
