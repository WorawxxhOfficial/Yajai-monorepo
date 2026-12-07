// What the device keeps in NVS so it runs on its own without the network (BRD 11): the last config, the plate
// position, which slots of the cycle are done, and up to 200 unsent events (oldest dropped first).
// All methods are safe to call from both tasks.
#pragma once
#include <Arduino.h>
#include <Preferences.h>

#include "config.h"
#include "yajai_core.h"

struct DeviceConfig {
  bool valid = false;
  uint32_t version = 0;
  int schedule[yj::ROUNDS] = {8 * 60, 12 * 60, 18 * 60, 21 * 60};
  bool hasCycle = false;
  yj::Date cycleStart;
  uint8_t slots[yj::SLOTS] = {0};
  int nightStart = 22 * 60;
  int nightEnd = 6 * 60;
  int repeatAfter = 10;
  int silenceAfter = 60;
  int closeAfter[yj::ROUNDS] = {180, 180, 120, 120};
};

class Store {
 public:
  void begin();

  DeviceConfig config();
  void setConfig(const DeviceConfig& c);

  int position();
  void setPosition(int position);

  // slots already dispensed or sent to the bin in the current cycle
  bool handled(int slot);
  void markHandled(int slot);
  uint32_t handledMask();  // bit n-1 = slot n handled in the current cycle
  // a refill finished on the day the last one started: same cycle date, new pills
  void resetHandled();

  // events: `push` gives the event its seq. A pair_confirmed left over from before a power cut is not sent again
  // (its 60 s are long gone, and the pairing id is not kept in NVS).
  void push(yj::Event e);
  size_t pending();
  size_t peek(yj::Event* out, size_t max);
  void drop(size_t n);
  uint32_t dropped();

  // the 10-second hold (BRD 11): forget config, cycle progress and queued events
  void factoryReset();

  char bootId[13] = {0};

 private:
  // One queued event in NVS: 36 bytes. Error codes are stored as their index in ERROR_CODES (store.cpp).
  struct Saved {
    char bootId[13];
    uint8_t type, round, slot, byButton, code;
    uint32_t seq;
    uint32_t atS;
    int32_t days;
    uint16_t minutes;
  };
  // The ring is kept in NVS as fixed chunks, so a push rewrites one small blob, not the whole queue.
  static constexpr size_t CHUNK = 25;
  void saveChunk(size_t index);
  void saveHead();
  void loadQueue();
  static Saved toSaved(const yj::Event& e);
  static yj::Event fromSaved(const Saved& s);

  Preferences prefs_;
  SemaphoreHandle_t lock_ = nullptr;
  DeviceConfig config_;
  int position_ = 0;
  uint32_t handledMask_ = 0;
  long handledCycle_ = -1;
  yj::Event queue_[EVENT_QUEUE_MAX];
  size_t head_ = 0, count_ = 0;
  uint32_t seq_ = 0, dropped_ = 0;
};

extern Store store;
