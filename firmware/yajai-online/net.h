// The network side (BRD 10, 11), as one FreeRTOS task on core 0: Wi-Fi through WiFiManager, the clock (NTP and the
// server's time), GET /config into NVS, status every 60 s, queued events in batches, the command long-poll and acks.
// It never blocks the dispenser: they share only the queues and flags in shared.h and the Store.
#pragma once

namespace net {
void begin();
void task(void* arg);
}  // namespace net
