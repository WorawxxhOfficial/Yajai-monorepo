#include "hardware.h"

#include <Adafruit_NeoPixel.h>
#include <ESP32Servo.h>

#include <atomic>

#include "config.h"
#include "yajai_core.h"

namespace hw {
namespace {

Adafruit_NeoPixel ring(LED_COUNT, PIN_LEDS, NEO_GRB + NEO_KHZ800);
Servo diverter;

Light light = Light::Ready;
Sound sound = Sound::Off;
uint8_t beepsLeft = 0;
uint32_t beepUntil = 0;
uint32_t lastFrame = 0;

// full-step sequence (two coils on), 28BYJ-48 through ULN2003
constexpr uint8_t STEP_SEQ[4][4] = {{1, 1, 0, 0}, {0, 1, 1, 0}, {0, 0, 1, 1}, {1, 0, 0, 1}};
int stepPhase = 0;

// button
bool rawDown = false;
uint32_t rawSince = 0;
bool down = false;
uint32_t downAt = 0;
uint8_t holdBeeps = 0;
Press pending = Press::None;

// tray IR, debounced over TRAY_STABLE_MS
constexpr uint32_t TRAY_STABLE_MS = 1000;
bool trayRaw = false;
uint32_t traySince = 0;
std::atomic<bool> trayStable{false};

uint32_t rgb(uint8_t r, uint8_t g, uint8_t b) { return Adafruit_NeoPixel::Color(r, g, b); }
const uint32_t TEAL = rgb(14, 106, 101);
const uint32_t ORANGE = rgb(224, 122, 47);
const uint32_t SUN = rgb(242, 193, 78);
const uint32_t GREEN = rgb(40, 180, 90);
const uint32_t RED = rgb(170, 30, 30);
const uint32_t BLUE = rgb(40, 90, 230);
const uint32_t WHITE = rgb(120, 120, 120);

uint32_t scaled(uint32_t c, uint8_t level) {
  uint8_t r = (c >> 16) & 0xff, g = (c >> 8) & 0xff, b = c & 0xff;
  return rgb(r * level / 255, g * level / 255, b * level / 255);
}

void fill(uint32_t c) {
  for (uint8_t i = 0; i < LED_COUNT; i++) ring.setPixelColor(i, c);
}

void runner(uint32_t c, uint32_t ms, uint32_t period) {
  ring.clear();
  uint8_t head = (ms / period) % LED_COUNT;
  for (uint8_t k = 0; k < 3; k++) ring.setPixelColor((head + LED_COUNT - k) % LED_COUNT, scaled(c, 255 >> k));
}

void drawLight(uint32_t ms) {
  bool blink = (ms / 500) % 2 == 0;
  switch (light) {
    case Light::Ready: fill(scaled(TEAL, 60)); break;
    case Light::Due: fill(blink ? ORANGE : 0); break;
    case Light::Dispensing: runner(ORANGE, ms, 80); break;
    case Light::InTray: fill(GREEN); break;
    case Light::Taken: fill(scaled(GREEN, 40 + (ms / 8) % 120)); break;
    case Light::Closed: fill(scaled(RED, 60)); break;
    case Light::Refill: fill(SUN); break;
    case Light::Offline:
      fill(scaled(TEAL, 60));
      if ((ms / 250) % 8 == 0) ring.setPixelColor(0, BLUE);
      break;
    case Light::WifiSetup: runner(BLUE, ms, 120); break;
    case Light::Pairing: fill((ms / 150) % 2 ? TEAL : 0); break;
    case Light::NoClock: fill((ms / 1000) % 2 ? scaled(WHITE, 40) : 0); break;
  }
  ring.show();
}

// tone() restarts the PWM channel, so only call it when the note changes
unsigned buzzing = 0;
void buzz(unsigned hz) {
  if (hz == buzzing) return;
  buzzing = hz;
  if (hz == 0) noTone(PIN_BUZZER);
  else tone(PIN_BUZZER, hz);
}

void driveBuzzer(uint32_t ms) {
  // feedback beeps win over the alert: beepsLeft counts half periods, an even count left starts a beep
  if (beepsLeft > 0 || ms < beepUntil) {
    if (beepsLeft > 0 && ms >= beepUntil) {
      bool turnOn = beepsLeft % 2 == 0;
      beepsLeft--;
      beepUntil = ms + (turnOn ? 120 : 100);
      buzz(turnOn ? 2600 : 0);
    }
    return;
  }
  if (sound == Sound::Alert) {
    // four quick beeps, then a pause: 0.15 s on, 0.15 s off ×4, 0.8 s quiet
    uint32_t t = ms % 2000;
    bool on = t < 1200 && (t / 150) % 2 == 0;
    buzz(on ? 2200 : 0);
  } else {
    buzz(0);
  }
}

void sampleButton(uint32_t ms) {
  bool now = digitalRead(PIN_BUTTON) == LOW;
  if (now != rawDown) {
    rawDown = now;
    rawSince = ms;
  }
  if (rawDown == down || ms - rawSince < DEBOUNCE_MS) {
    if (down) {
      uint32_t held = ms - downAt;
      // a beep when each hold threshold is reached, so the user knows when to let go
      if (held >= HOLD_WIFI_SETUP_MS && holdBeeps == 0) { beep(1); holdBeeps = 1; }
      if (held >= HOLD_FACTORY_RESET_MS && holdBeeps == 1) { beep(3); holdBeeps = 2; }
    }
    return;
  }
  down = rawDown;
  if (down) {
    downAt = ms;
    holdBeeps = 0;
    return;
  }
  uint32_t held = ms - downAt;
  pending = held >= HOLD_FACTORY_RESET_MS ? Press::Hold10 : held >= HOLD_WIFI_SETUP_MS ? Press::Hold5 : Press::Short;
}

void sampleTray(uint32_t ms) {
  bool now = digitalRead(PIN_TRAY_IR) == LOW;
  if (now != trayRaw) {
    trayRaw = now;
    traySince = ms;
  } else if (ms - traySince >= TRAY_STABLE_MS) {
    trayStable.store(trayRaw);
  }
}

}  // namespace

void begin() {
  for (uint8_t pin : PIN_STEPPER) {
    pinMode(pin, OUTPUT);
    digitalWrite(pin, LOW);
  }
  pinMode(PIN_BUTTON, INPUT_PULLUP);
  pinMode(PIN_TRAY_IR, INPUT);  // GPIO 34/35 have no internal pull-ups; the modules drive the line
  pinMode(PIN_HALL, INPUT);
  pinMode(PIN_BUZZER, OUTPUT);
  ring.begin();
  ring.setBrightness(80);
  ring.clear();
  ring.show();
  diverter.setPeriodHertz(50);
  diverter.attach(PIN_SERVO, 500, 2400);
  divertTo(SERVO_TRAY_DEG);
  trayRaw = digitalRead(PIN_TRAY_IR) == LOW;
  trayStable.store(trayRaw);
}

void tick() {
  uint32_t ms = millis();
  sampleButton(ms);
  sampleTray(ms);
  driveBuzzer(ms);
  if (ms - lastFrame >= 30) {
    lastFrame = ms;
    drawLight(ms);
  }
}

void setLight(Light l) { light = l; }
void setSound(Sound s) { sound = s; }

void beep(uint8_t n) {
  beepsLeft = n * 2;
  beepUntil = millis();
}

Press takePress() {
  Press p = pending;
  pending = Press::None;
  return p;
}

bool trayHasPills() { return trayStable.load(); }

bool atHomeMark() { return HAS_HALL_SENSOR && digitalRead(PIN_HALL) == LOW; }

void stepPosition(int from, bool forward) {
  long steps = forward ? yj::stepsToNext(from) : yj::stepsToNext((from + yj::POSITIONS - 1) % yj::POSITIONS);
  for (long i = 0; i < steps; i++) {
    stepPhase = (stepPhase + (forward ? 1 : 3)) % 4;
    for (uint8_t c = 0; c < 4; c++) digitalWrite(PIN_STEPPER[c], STEP_SEQ[stepPhase][c]);
    delayMicroseconds(STEP_INTERVAL_US);
    if (i % 16 == 0) tick();
  }
}

void releasePlate() {
  for (uint8_t pin : PIN_STEPPER) digitalWrite(pin, LOW);
}

void divertTo(int degrees) {
  diverter.write(degrees);
  uint32_t until = millis() + SERVO_SETTLE_MS;
  while (millis() < until) {
    tick();
    delay(5);
  }
}

}  // namespace hw
