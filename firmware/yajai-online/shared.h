// What the network task (core 0) and the dispenser loop (core 1) hand each other. Commands go one way through
// `commandQueue`, their results come back through `ackQueue`; everything else shared is an atomic flag.
#pragma once
#include <Arduino.h>

#include <atomic>

#include "yajai_core.h"

enum class CommandType : uint8_t {
  Dispense, PairConfirm, RefillGoto, RefillEnd, SkipSlot, SnoozeUntil, Home, TestSound, ReloadConfig,
};

// One command from GET /device/v1/commands, already validated by the network task.
struct Command {
  char id[37] = {0};
  CommandType type = CommandType::TestSound;
  yj::Date date;
  int round = 0;
  int slot = 0;
  int seconds = 0;
  int64_t untilS = 0;
  char pairingId[37] = {0};
};

// The result of one command, sent as POST /device/v1/commands/:id/ack.
struct Ack {
  char id[37] = {0};
  bool ok = true;
  char reason[48] = {0};
};

Ack ackOk(const Command& c);
Ack ackError(const Command& c, const char* reason);

enum class WifiRequest : uint8_t { None, Setup, Reset };

namespace shared {
extern QueueHandle_t commandQueue;  // net → dispenser, Command
extern QueueHandle_t ackQueue;      // dispenser → net, Ack
extern std::atomic<uint8_t> wifiRequest;  // WifiRequest, set by the button, done by the network task
extern std::atomic<bool> wifiPortalOpen;
extern std::atomic<bool> online;          // a request reached the server in the last 3 minutes
void begin();
}  // namespace shared

// The device clock in epoch seconds (UTC). False until NTP or the server has set it.
bool clockValid();
int64_t nowS();
