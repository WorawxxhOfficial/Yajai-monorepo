#include "shared.h"

#include <string.h>
#include <time.h>

namespace shared {
QueueHandle_t commandQueue = nullptr;
QueueHandle_t ackQueue = nullptr;
std::atomic<uint8_t> wifiRequest{static_cast<uint8_t>(WifiRequest::None)};
std::atomic<bool> wifiPortalOpen{false};
std::atomic<bool> online{false};

void begin() {
  // the server sends at most 20 commands per answer
  commandQueue = xQueueCreate(20, sizeof(Command));
  ackQueue = xQueueCreate(20, sizeof(Ack));
}
}  // namespace shared

Ack ackOk(const Command& c) {
  Ack a;
  memcpy(a.id, c.id, sizeof a.id);
  return a;
}

Ack ackError(const Command& c, const char* reason) {
  Ack a = ackOk(c);
  a.ok = false;
  snprintf(a.reason, sizeof a.reason, "%s", reason);
  return a;
}

// 2024-01-01: any earlier time means the clock was never set
static constexpr time_t CLOCK_FLOOR = 1704067200;

bool clockValid() { return time(nullptr) > CLOCK_FLOOR; }

int64_t nowS() { return static_cast<int64_t>(time(nullptr)); }
