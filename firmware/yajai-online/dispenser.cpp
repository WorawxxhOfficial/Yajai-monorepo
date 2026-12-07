#include "dispenser.h"

#include <string.h>

#include "config.h"
#include "hardware.h"

Dispenser dispenser;

namespace {
constexpr int64_t LIGHT_HOLD_S = 60;    // "taken" and "closed" lights
constexpr int64_t TRAY_SEEN_WITHIN_S = 30;
}  // namespace

void Dispenser::tick() {
  refreshConfig();
  int64_t now = nowS();
  handleCommands(now);
  Round closed;
  Round due = clockValid() && !refill_ ? dueRound(now, &closed) : Round();
  if (closed.found && !tray_.active) {
    // BRD 4.2: a round that closed without being taken goes to the bin, never to the tray
    const char* why = sendToBin(closed.slot, now);
    if (why == nullptr) closedUntil_ = now + LIGHT_HOLD_S;
    else if (!((binRefused_ >> (closed.slot - 1)) & 1u)) {
      binRefused_ |= 1u << (closed.slot - 1);
      push(yj::EventType::Error, yj::Date(), 0, 0, false, why, now);
    }
  }
  watchTray(now);
  handlePress(due, now);
  alertAndSound(due, now);
  showLight(due, now);
}

void Dispenser::refreshConfig() {
  DeviceConfig c = store.config();
  if (c.version == cfg_.version && c.valid == cfg_.valid) return;
  bool sameCycle = c.hasCycle == cfg_.hasCycle && (!c.hasCycle || yj::daysFromCivil(c.cycleStart) == yj::daysFromCivil(cfg_.cycleStart));
  if (refillEnded_ && sameCycle && cfg_.valid) store.resetHandled();  // refilled again on the cycle's first day
  if (!sameCycle || refillEnded_) {
    alerted_ = 0;
    binRefused_ = 0;
    memset(snoozed_, 0, sizeof snoozed_);
  }
  refillEnded_ = false;
  cfg_ = c;
}

int64_t Dispenser::slotStart(int slot) const {
  long day = yj::daysFromCivil(cfg_.cycleStart) + yj::slotDay(slot);
  return yj::bangkokEpoch(yj::civilFromDays(day), cfg_.schedule[yj::slotRound(slot)]);
}

// The open round with pills to give (latest start wins), and one closed round still holding pills, if any.
// Yesterday is included because a bedtime round may stay open past midnight.
Dispenser::Round Dispenser::dueRound(int64_t now, Round* closed) {
  Round due;
  if (!cfg_.valid || !cfg_.hasCycle) return due;
  uint32_t done = store.handledMask();
  long today = yj::daysFromCivil(yj::bangkokDate(now));
  for (long day = today - 1; day <= today; day++) {
    yj::Date date = yj::civilFromDays(day);
    for (int r = 0; r < yj::ROUNDS; r++) {
      int slot = yj::slotOfRound(cfg_.cycleStart, date, r);
      if (slot == 0 || cfg_.slots[slot - 1] == 0 || ((done >> (slot - 1)) & 1u)) continue;
      int64_t start = yj::bangkokEpoch(date, cfg_.schedule[r]);
      yj::Phase phase = yj::roundPhase(start, cfg_.closeAfter[r], now);
      Round found{true, date, r, slot, start};
      if (phase == yj::Phase::Open && (!due.found || start > due.startS)) due = found;
      if (phase == yj::Phase::Closed && !closed->found) *closed = found;
    }
  }
  return due;
}

// Why the plate may not turn forward to `slot` now, or nullptr. Turning drops every slot it passes, so a slot whose
// round has not started yet must never be passed.
const char* Dispenser::checkWalk(int slot, int64_t now) {
  int passed[yj::SLOTS];
  int n = yj::slotsPassed(store.position(), slot, cfg_.slots, store.handledMask(), passed);
  for (int i = 0; i < n; i++) {
    if (slotStart(passed[i]) > now) return "plate_order";
  }
  return nullptr;
}

// Turn forward to `target`. Slots passed on the way still holding pills are missed rounds: they go to the bin.
void Dispenser::walkForward(int target, int degrees, int64_t now) {
  int passed[yj::SLOTS];
  int n = yj::slotsPassed(store.position(), target, cfg_.slots, store.handledMask(), passed);
  int next = 0;
  hw::setLight(hw::Light::Dispensing);
  hw::divertTo(SERVO_BIN_DEG);
  for (int pos = store.position(); pos != target;) {
    if (yj::nextPosition(pos) == target) hw::divertTo(degrees);
    hw::stepPosition(pos, true);
    pos = yj::nextPosition(pos);
    store.setPosition(pos);
    if (next < n && passed[next] == pos) {
      delay(DROP_WAIT_MS);
      push(yj::EventType::SkippedToBin, yj::Date(), 0, pos, false, "", now);
      store.markHandled(pos);
      next++;
    }
  }
  hw::releasePlate();
  delay(DROP_WAIT_MS);
}

const char* Dispenser::dispense(const Round& r, bool byButton, int64_t now) {
  if ((store.handledMask() >> (r.slot - 1)) & 1u) return "already_dispensed";
  if (yj::roundPhase(r.startS, cfg_.closeAfter[r.round], now) == yj::Phase::Closed) return "round_closed";
  if (hw::trayHasPills() || tray_.active) return "tray_not_empty";
  if (const char* why = checkWalk(r.slot, now)) return why;
  walkForward(r.slot, SERVO_TRAY_DEG, now);
  store.markHandled(r.slot);
  hw::divertTo(SERVO_TRAY_DEG);
  push(yj::EventType::Dispensed, r.date, r.round, r.slot, byButton, "", now);
  tray_ = Tray();
  tray_.active = true;
  tray_.date = r.date;
  tray_.round = r.round;
  tray_.atS = now;
  return nullptr;
}

const char* Dispenser::sendToBin(int slot, int64_t now) {
  if ((store.handledMask() >> (slot - 1)) & 1u) return nullptr;
  if (const char* why = checkWalk(slot, now)) return why;
  walkForward(slot, SERVO_BIN_DEG, now);
  store.markHandled(slot);
  hw::divertTo(SERVO_TRAY_DEG);  // the diverter rests at the tray (parts.ts)
  push(yj::EventType::SkippedToBin, yj::Date(), 0, slot, false, "", now);
  return nullptr;
}

// Refill mode moves straight between fill stops; see yj::refillStop for why no filled slot ever drops.
void Dispenser::refillGoto(int slot) {
  if (!refill_) {
    refill_ = true;
    refillAt_ = store.position();
    hw::divertTo(SERVO_BIN_DEG);  // whatever is left of the old cycle goes to the bin
  }
  int target = yj::refillStop(slot);
  hw::setLight(hw::Light::Dispensing);
  while (refillAt_ != target) {
    bool forward = target > refillAt_;
    hw::stepPosition(refillAt_ % yj::POSITIONS, forward);
    refillAt_ += forward ? 1 : -1;
    store.setPosition(refillAt_ % yj::POSITIONS);
  }
  hw::releasePlate();
}

// Back to the gap the way the plate came: only slots already handled pass the hole.
void Dispenser::goHome() {
  hw::setLight(hw::Light::Dispensing);
  hw::divertTo(SERVO_BIN_DEG);
  for (int pos = store.position(); pos != 0; pos--) {
    hw::stepPosition(pos, false);
    store.setPosition(pos - 1);
  }
  hw::releasePlate();
  hw::divertTo(SERVO_TRAY_DEG);
  refill_ = false;
  refillEnded_ = false;  // a cancelled refill keeps the old cycle (BRD 4.8)
  refillAt_ = 0;
}

void Dispenser::watchTray(int64_t now) {
  if (!tray_.active) return;
  bool pills = hw::trayHasPills();
  if (pills) tray_.seen = true;
  if (!tray_.seen) {
    if (now - tray_.atS < TRAY_SEEN_WITHIN_S) return;
    // the sensor never saw the pills: say so instead of guessing that they were taken
    push(yj::EventType::Error, yj::Date(), 0, 0, false, "tray_sensor_no_pills", now);
    tray_.active = false;
    return;
  }
  if (!pills) {
    push(yj::EventType::TrayPicked, tray_.date, tray_.round, 0, false, "", now);
    tray_.active = false;
    takenUntil_ = now + LIGHT_HOLD_S;
    return;
  }
  if (!tray_.timeoutSent && now - tray_.atS >= static_cast<int64_t>(TRAY_TIMEOUT_S)) {
    push(yj::EventType::TrayTimeout, tray_.date, tray_.round, 0, false, "", now);
    tray_.timeoutSent = true;
  }
}

void Dispenser::alertAndSound(const Round& due, int64_t now) {
  bool sound = millis() < testSoundUntilMs_;
  if (due.found && !tray_.active) {
    if (!((alerted_ >> (due.slot - 1)) & 1u)) {
      push(yj::EventType::RoundAlert, due.date, due.round, 0, false, "", now);
      alerted_ |= 1u << (due.slot - 1);
    }
    bool night = yj::inNight(yj::bangkokMinute(now), cfg_.nightStart, cfg_.nightEnd);
    sound = sound || yj::soundDue(due.startS, now, cfg_.repeatAfter, cfg_.silenceAfter, night, snoozed_[due.slot]);
  }
  hw::setSound(sound ? hw::Sound::Alert : hw::Sound::Off);
}

void Dispenser::showLight(const Round& due, int64_t now) {
  hw::Light l = hw::Light::Ready;
  if (shared::wifiPortalOpen.load()) l = hw::Light::WifiSetup;
  else if (millis() < pairUntilMs_) l = hw::Light::Pairing;
  else if (refill_) l = hw::Light::Refill;
  else if (!clockValid()) l = hw::Light::NoClock;
  else if (tray_.active) l = hw::Light::InTray;
  else if (due.found) l = hw::Light::Due;
  else if (now < takenUntil_) l = hw::Light::Taken;
  else if (now < closedUntil_) l = hw::Light::Closed;
  else if (!shared::online.load()) l = hw::Light::Offline;
  hw::setLight(l);
}

void Dispenser::handlePress(const Round& due, int64_t now) {
  hw::Press p = hw::takePress();
  if (p == hw::Press::Hold5) shared::wifiRequest.store(static_cast<uint8_t>(WifiRequest::Setup));
  if (p == hw::Press::Hold10) shared::wifiRequest.store(static_cast<uint8_t>(WifiRequest::Reset));
  if (p != hw::Press::Short) return;
  if (millis() < pairUntilMs_) {
    push(yj::EventType::PairConfirmed, yj::Date(), 0, 0, false, pairingId_, now);
    pairUntilMs_ = 0;
    hw::beep(1);
    return;
  }
  if (!due.found || refill_) {
    hw::beep(2);  // nothing to give now
    return;
  }
  const char* why = dispense(due, true, now);
  if (why != nullptr) {
    hw::beep(2);
    push(yj::EventType::Error, yj::Date(), 0, 0, false, why, now);
  }
}

void Dispenser::push(yj::EventType type, const yj::Date& date, int round, int slot, bool byButton, const char* text, int64_t now) {
  yj::Event e;
  e.type = type;
  e.atS = now;
  e.date = date;
  e.round = static_cast<uint8_t>(round);
  e.slot = static_cast<uint8_t>(slot);
  e.byButton = byButton;
  snprintf(e.text, sizeof e.text, "%s", text);
  store.push(e);
}

// ---------------------------------------------------------------- commands (docs/DEVICE-PROTOCOL.md)

void Dispenser::handleCommands(int64_t now) {
  Command c;
  while (xQueueReceive(shared::commandQueue, &c, 0) == pdTRUE) {
    Ack a;
    bool repeat = false;
    for (const Ack& r : recent_) {
      if (r.id[0] != '\0' && strcmp(r.id, c.id) == 0) {
        a = r;
        repeat = true;
      }
    }
    if (!repeat) {
      a = run(c, now);
      recent_[recentNext_] = a;
      recentNext_ = (recentNext_ + 1) % (sizeof recent_ / sizeof recent_[0]);
    }
    if (xQueueSend(shared::ackQueue, &a, pdMS_TO_TICKS(1000)) != pdTRUE) {
      // the network task is far behind; the server sends the command again after 60 s and it is acked from recent_
      log_w("ack queue full, ack of %s deferred", a.id);
    }
  }
}

Ack Dispenser::run(const Command& c, int64_t now) {
  switch (c.type) {
    case CommandType::Dispense: {
      if (!clockValid()) return ackError(c, "no_clock");  // without the time a closed round looks open
      int slot = cfg_.hasCycle ? yj::slotOfRound(cfg_.cycleStart, c.date, c.round) : 0;
      if (slot == 0) return ackError(c, "not_in_cycle");
      if (cfg_.slots[slot - 1] == 0) return ackError(c, "slot_empty");
      if (refill_) return ackError(c, "refill_mode");
      Round r{true, c.date, c.round, slot, yj::bangkokEpoch(c.date, cfg_.schedule[c.round])};
      const char* why = dispense(r, false, now);
      return why == nullptr ? ackOk(c) : ackError(c, why);
    }
    case CommandType::SkipSlot: {
      if (refill_) return ackError(c, "refill_mode");
      const char* why = sendToBin(c.slot, now);
      return why == nullptr ? ackOk(c) : ackError(c, why);
    }
    case CommandType::SnoozeUntil: {
      int slot = cfg_.hasCycle ? yj::slotOfRound(cfg_.cycleStart, c.date, c.round) : 0;
      if (slot == 0) return ackError(c, "not_in_cycle");
      snoozed_[slot] = c.untilS;
      return ackOk(c);
    }
    case CommandType::PairConfirm:
      snprintf(pairingId_, sizeof pairingId_, "%s", c.pairingId);
      pairUntilMs_ = millis() + static_cast<uint32_t>(c.seconds) * 1000;
      hw::beep(2);
      return ackOk(c);
    case CommandType::RefillGoto:
      refillGoto(c.slot);
      push(yj::EventType::RefillSlotReady, yj::Date(), 0, c.slot, false, "", now);
      return ackOk(c);
    case CommandType::RefillEnd:
      if (refill_) refillEnded_ = true;
      refill_ = false;
      hw::divertTo(SERVO_TRAY_DEG);
      return ackOk(c);
    case CommandType::Home:
      goHome();
      if (HAS_HALL_SENSOR && !hw::atHomeMark()) push(yj::EventType::Error, yj::Date(), 0, 0, false, "home_mark_missing", now);
      push(yj::EventType::Homed, yj::Date(), 0, 0, false, "", now);
      return ackOk(c);
    case CommandType::TestSound:
      testSoundUntilMs_ = millis() + 3000;
      return ackOk(c);
    case CommandType::ReloadConfig:
      return ackOk(c);  // the network task fetches the config itself
  }
  return ackError(c, "unknown_command");
}
