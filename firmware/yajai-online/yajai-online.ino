// YaJai online firmware (BRD 11). Pins and timing: config.h. Device credentials: secrets.h from
// `pnpm provision-device` (never committed). Protocol: docs/DEVICE-PROTOCOL.md. Build and flash: README.md.
//
// Core 1 (this loop): the dispenser and every pin, driven by the config kept in NVS, so rounds run without
// the network. Core 0: the network task (net.cpp). They meet only in shared.h and the Store.
#include "config.h"
#include "dispenser.h"
#include "hardware.h"
#include "net.h"
#include "shared.h"
#include "store.h"

void setup() {
  Serial.begin(115200);
  log_i("YaJai %s", FW_VERSION);
  store.begin();
  shared::begin();
  hw::begin();
  net::begin();
  xTaskCreatePinnedToCore(net::task, "net", 16384, nullptr, 1, nullptr, 0);
}

void loop() {
  dispenser.tick();
  hw::tick();
  delay(10);
}
