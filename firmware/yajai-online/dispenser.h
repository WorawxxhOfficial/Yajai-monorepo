// The round state machine (BRD 4, 11): alerts and sounds, dispensing on a button press or a `dispense` command,
// closed rounds to the bin, the tray sensor, refill mode and the other commands. Runs in the Arduino loop (core 1)
// from the config kept in NVS, so it works the same without the network.
#pragma once
#include <Arduino.h>

#include "shared.h"
#include "store.h"

class Dispenser {
 public:
  void tick();

 private:
  struct Round {
    bool found = false;
    yj::Date date;
    int round = 0;
    int slot = 0;
    int64_t startS = 0;
  };
  struct Tray {
    bool active = false;
    bool seen = false;  // the IR saw the pills at least once
    bool timeoutSent = false;
    yj::Date date;
    int round = 0;
    int64_t atS = 0;
  };

  void refreshConfig();
  Round dueRound(int64_t now, Round* closed);
  int64_t slotStart(int slot) const;
  const char* checkWalk(int slot, int64_t now);
  void walkForward(int target, int degrees, int64_t now);
  const char* dispense(const Round& r, bool byButton, int64_t now);
  const char* sendToBin(int slot, int64_t now);
  void refillGoto(int slot);
  void goHome();
  void watchTray(int64_t now);
  void alertAndSound(const Round& due, int64_t now);
  void showLight(const Round& due, int64_t now);

  void handleCommands(int64_t now);
  Ack run(const Command& c, int64_t now);
  void handlePress(const Round& due, int64_t now);
  void push(yj::EventType type, const yj::Date& date, int round, int slot, bool byButton, const char* text, int64_t now);

  DeviceConfig cfg_;
  uint32_t alerted_ = 0;           // round_alert sent, bit per slot
  uint32_t binRefused_ = 0;        // closed rounds that could not go to the bin (error sent once)
  int64_t snoozed_[yj::SLOTS + 1] = {0};
  bool refill_ = false;
  int refillAt_ = 0;               // 0..29 while in refill mode (29 = the gap after a full turn)
  bool refillEnded_ = false;       // a new config after refill_end starts the cycle's slots afresh
  Tray tray_;
  int64_t takenUntil_ = 0, closedUntil_ = 0;
  uint32_t pairUntilMs_ = 0;
  char pairingId_[37] = {0};
  uint32_t testSoundUntilMs_ = 0;
  // the last executed commands, so a command sent again (its ack was lost) is acked again, not run twice
  Ack recent_[16];
  uint8_t recentNext_ = 0;
};

extern Dispenser dispenser;
