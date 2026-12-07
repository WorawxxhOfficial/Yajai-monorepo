// Host test of the NVS event ring and slot progress (store.cpp) on an in-memory NVS (test/host/Preferences.h).
// Built and run by `pnpm firmware-check`. Prints "ok" or the first failure and exits 1.
#include <cstdio>
#include <cstdlib>
#include <cstring>

#include "../store.h"

static void expect(bool ok, const char* what) {
  if (!ok) {
    std::printf("FAIL %s\n", what);
    std::exit(1);
  }
}

static yj::Event event(yj::EventType type, int slot) {
  yj::Event e;
  e.type = type;
  e.atS = 1800000000 + slot;
  e.slot = static_cast<uint8_t>(slot);
  if (type == yj::EventType::Error) std::snprintf(e.text, sizeof e.text, "tray_not_empty");
  if (type == yj::EventType::PairConfirmed) std::snprintf(e.text, sizeof e.text, "00000000-0000-4000-8000-000000000000");
  return e;
}

static void ringKeepsTheNewest200() {
  Store s;
  s.begin();
  for (int i = 0; i < 230; i++) s.push(event(yj::EventType::SkippedToBin, i % 28 + 1));
  expect(s.pending() == EVENT_QUEUE_MAX, "queue holds 200");
  expect(s.dropped() == 30, "30 oldest dropped");
  yj::Event first;
  s.peek(&first, 1);
  expect(first.seq == 30, "oldest kept is seq 30");
}

static void survivesAPowerCut() {
  fake::nvs().clear();
  char boot[13];
  {
    Store s;
    s.begin();
    std::memcpy(boot, s.bootId, sizeof boot);
    for (int i = 0; i < 60; i++) s.push(event(i == 5 ? yj::EventType::Error : yj::EventType::Dispensed, i % 28 + 1));
    s.push(event(yj::EventType::PairConfirmed, 0));
    s.push(event(yj::EventType::Homed, 0));
    s.drop(40);
  }
  Store again;
  again.begin();
  expect(std::strcmp(again.bootId, boot) != 0, "a new bootId after power-on");
  expect(again.pending() == 21, "20 dispensed + homed kept, pair_confirmed left out");
  yj::Event got[30];
  size_t n = again.peek(got, 30);
  expect(n == 21 && got[0].seq == 40 && got[19].seq == 59 && got[20].type == yj::EventType::Homed, "order and seq kept");
  expect(std::strcmp(got[0].bootId, boot) == 0, "events keep the bootId they were made with");
  Store third;  // the compacted ring reads back the same
  third.begin();
  expect(third.pending() == 21, "compacted ring is stable");
}

static void errorCodesRoundTrip() {
  fake::nvs().clear();
  {
    Store s;
    s.begin();
    s.push(event(yj::EventType::Error, 0));
  }
  Store again;
  again.begin();
  yj::Event e;
  again.peek(&e, 1);
  expect(std::strcmp(e.text, "tray_not_empty") == 0, "error code read back");
}

static void handledFollowsTheCycle() {
  fake::nvs().clear();
  Store s;
  s.begin();
  DeviceConfig c;
  c.valid = true;
  c.hasCycle = true;
  yj::parseDate("2026-12-07", c.cycleStart);
  s.setConfig(c);
  s.markHandled(3);
  expect(s.handled(3) && !s.handled(4) && s.handledMask() == 0b100, "slot 3 handled");
  yj::parseDate("2026-12-14", c.cycleStart);
  s.setConfig(c);
  expect(!s.handled(3) && s.handledMask() == 0, "a new cycle starts with nothing handled");
  s.markHandled(1);
  s.resetHandled();
  expect(s.handledMask() == 0, "resetHandled clears the cycle");
}

int main() {
  ringKeepsTheNewest200();
  survivesAPowerCut();
  errorCodesRoundTrip();
  handledFollowsTheCycle();
  std::printf("ok\n");
  return 0;
}
