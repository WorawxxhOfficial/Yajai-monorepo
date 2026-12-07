// Everything that touches a pin: plate stepper, diverter servo, button, LED ring, buzzer, tray IR and Hall sensor.
// Called only from the dispenser loop (core 1), except trayHasPills() which is safe from any task.
#pragma once
#include <Arduino.h>

namespace hw {

// Light states of the design's state table (BRD 11), highest priority first where several apply.
enum class Light : uint8_t {
  Ready,       // dim teal: waiting for the next round
  Due,         // orange blinking: time to take the pills
  Dispensing,  // orange running light: the plate is turning
  InTray,      // green: pills are in the tray
  Taken,       // green fading: picked up (one minute)
  Closed,      // dim red: the round closed and went to the bin (one minute)
  Refill,      // sun yellow: refill mode
  Offline,     // teal with one blue blink: no Wi-Fi or no server
  WifiSetup,   // blue running light: the YaJai-Setup access point is open
  Pairing,     // teal fast blink: press the button to confirm pairing
  NoClock,     // slow white blink: the time is not known yet, nothing is dispensed
};

enum class Press : uint8_t { None, Short, Hold5, Hold10 };

enum class Sound : uint8_t { Off, Alert };

void begin();
// LED animation, buzzer pattern, button and tray sampling; call every few milliseconds.
void tick();
void setLight(Light l);
void setSound(Sound s);
// one short beep (feedback), n times
void beep(uint8_t n);
// the last finished press, once
Press takePress();
bool trayHasPills();
bool atHomeMark();  // Hall sensor sees the magnet under the gap

// Turn the plate one position (forward = dispensing direction). Blocking for about 160 ms; keeps the LEDs alive.
void stepPosition(int from, bool forward);
void releasePlate();  // coils off after a move, so the motor stays cool
void divertTo(int degrees);

}  // namespace hw
