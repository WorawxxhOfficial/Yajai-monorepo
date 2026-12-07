// Pins and timing of the YaJai dispenser. Pins follow the project proposal (section 8.4) as recorded in
// apps/web-prototype/src/exploded/parts.ts; change them here only.
#pragma once
#include <stdint.h>

#define FW_VERSION "yajai-online-1.0.0"

// 28BYJ-48 through a ULN2003 board
constexpr uint8_t PIN_STEPPER[4] = {32, 33, 25, 26};
// SG90 diverter: 0° = front tray, 60° = back bin
constexpr uint8_t PIN_SERVO = 13;
constexpr int SERVO_TRAY_DEG = 0;
constexpr int SERVO_BIN_DEG = 60;
// big front button to GND (internal pull-up)
constexpr uint8_t PIN_BUTTON = 27;
// WS2812 ring
constexpr uint8_t PIN_LEDS = 14;
constexpr uint8_t LED_COUNT = 12;
constexpr uint8_t PIN_BUZZER = 4;
// FC-51 IR over the tray: LOW = something in the tray
constexpr uint8_t PIN_TRAY_IR = 34;
// Hall sensor under the gap position: LOW = magnet (optional on Lite; homing then trusts the stored position)
constexpr uint8_t PIN_HALL = 35;
constexpr bool HAS_HALL_SENSOR = true;

constexpr uint16_t STEP_INTERVAL_US = 2200;  // ~13 rpm, gentle on the pills
constexpr uint32_t SERVO_SETTLE_MS = 400;
constexpr uint32_t DROP_WAIT_MS = 1200;     // time for pills to slide down the ramp

// button (BRD 11, design F5)
constexpr uint32_t DEBOUNCE_MS = 40;
constexpr uint32_t HOLD_WIFI_SETUP_MS = 5000;
constexpr uint32_t HOLD_FACTORY_RESET_MS = 10000;

// protocol (docs/DEVICE-PROTOCOL.md)
constexpr uint32_t STATUS_EVERY_MS = 60000;
constexpr uint16_t LONG_POLL_SECONDS = 25;
constexpr uint16_t EVENT_QUEUE_MAX = 200;  // DEVICE_OFFLINE_QUEUE_MAX
constexpr uint8_t EVENTS_PER_BATCH = 50;   // DEVICE_EVENTS_MAX_BATCH
constexpr uint32_t RETRY_AFTER_MS = 5000;

// tray (parts.ts): pills left in the tray for 10 minutes = tell the caregivers
constexpr uint32_t TRAY_TIMEOUT_S = 10 * 60;
