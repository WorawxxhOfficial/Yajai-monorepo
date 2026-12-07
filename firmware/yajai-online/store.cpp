#include "store.h"

#include <esp_random.h>
#include <string.h>

Store store;

static_assert(EVENT_QUEUE_MAX % 25 == 0, "the NVS ring is stored in chunks of 25 events");

namespace {
// every error code the firmware sends (dispenser.cpp); anything else is stored as device_error
const char* const ERROR_CODES[] = {
  "device_error", "tray_not_empty", "round_closed", "already_dispensed", "plate_order", "tray_sensor_no_pills",
  "home_mark_missing", "not_in_cycle", "slot_empty", "refill_mode",
};
constexpr uint8_t ERROR_CODE_COUNT = sizeof ERROR_CODES / sizeof ERROR_CODES[0];

uint8_t errorIndex(const char* code) {
  for (uint8_t i = 0; i < ERROR_CODE_COUNT; i++) {
    if (strcmp(code, ERROR_CODES[i]) == 0) return i;
  }
  return 0;
}

class Guard {
 public:
  explicit Guard(SemaphoreHandle_t l) : l_(l) { xSemaphoreTake(l_, portMAX_DELAY); }
  ~Guard() { xSemaphoreGive(l_); }
 private:
  SemaphoreHandle_t l_;
};
}  // namespace

void Store::begin() {
  lock_ = xSemaphoreCreateMutex();
  prefs_.begin("yajai", false);
  if (prefs_.getBytesLength("cfg") == sizeof(DeviceConfig)) prefs_.getBytes("cfg", &config_, sizeof(DeviceConfig));
  position_ = prefs_.getInt("pos", 0);
  if (position_ < 0 || position_ > yj::SLOTS) position_ = 0;
  handledMask_ = prefs_.getUInt("done", 0);
  handledCycle_ = prefs_.getLong("doneCycle", -1);
  loadQueue();
  // a new bootId at every power-on; seq restarts at 0 (docs/DEVICE-PROTOCOL.md)
  snprintf(bootId, sizeof bootId, "%08lx%04lx", static_cast<unsigned long>(esp_random()),
           static_cast<unsigned long>(esp_random() & 0xffff));
}

DeviceConfig Store::config() {
  Guard g(lock_);
  return config_;
}

void Store::setConfig(const DeviceConfig& c) {
  Guard g(lock_);
  config_ = c;
  prefs_.putBytes("cfg", &config_, sizeof(DeviceConfig));
}

int Store::position() {
  Guard g(lock_);
  return position_;
}

void Store::setPosition(int p) {
  Guard g(lock_);
  position_ = p;
  prefs_.putInt("pos", p);
}

bool Store::handled(int slot) {
  Guard g(lock_);
  long cycle = config_.hasCycle ? yj::daysFromCivil(config_.cycleStart) : -1;
  if (cycle != handledCycle_ || slot < 1 || slot > yj::SLOTS) return false;
  return (handledMask_ >> (slot - 1)) & 1u;
}

void Store::markHandled(int slot) {
  Guard g(lock_);
  long cycle = config_.hasCycle ? yj::daysFromCivil(config_.cycleStart) : -1;
  if (cycle != handledCycle_) {
    handledCycle_ = cycle;
    handledMask_ = 0;
    prefs_.putLong("doneCycle", cycle);
  }
  if (slot >= 1 && slot <= yj::SLOTS) handledMask_ |= (1u << (slot - 1));
  prefs_.putUInt("done", handledMask_);
}

uint32_t Store::handledMask() {
  Guard g(lock_);
  long cycle = config_.hasCycle ? yj::daysFromCivil(config_.cycleStart) : -1;
  return cycle == handledCycle_ ? handledMask_ : 0;
}

void Store::resetHandled() {
  Guard g(lock_);
  handledMask_ = 0;
  prefs_.putUInt("done", 0);
}

void Store::push(yj::Event e) {
  Guard g(lock_);
  memcpy(e.bootId, bootId, sizeof e.bootId);
  e.seq = seq_++;
  if (count_ == EVENT_QUEUE_MAX) {
    head_ = (head_ + 1) % EVENT_QUEUE_MAX;
    count_--;
    dropped_++;
  }
  size_t index = (head_ + count_) % EVENT_QUEUE_MAX;
  queue_[index] = e;
  count_++;
  saveChunk(index);
  saveHead();
}

size_t Store::pending() {
  Guard g(lock_);
  return count_;
}

size_t Store::peek(yj::Event* out, size_t max) {
  Guard g(lock_);
  size_t n = count_ < max ? count_ : max;
  for (size_t i = 0; i < n; i++) out[i] = queue_[(head_ + i) % EVENT_QUEUE_MAX];
  return n;
}

void Store::drop(size_t n) {
  Guard g(lock_);
  if (n > count_) n = count_;
  head_ = (head_ + n) % EVENT_QUEUE_MAX;
  count_ -= n;
  saveHead();
}

uint32_t Store::dropped() {
  Guard g(lock_);
  return dropped_;
}

void Store::factoryReset() {
  Guard g(lock_);
  prefs_.clear();
  config_ = DeviceConfig();
  position_ = 0;
  handledMask_ = 0;
  handledCycle_ = -1;
  head_ = count_ = 0;
}

Store::Saved Store::toSaved(const yj::Event& e) {
  Saved s{};
  memcpy(s.bootId, e.bootId, sizeof s.bootId);
  s.type = static_cast<uint8_t>(e.type);
  s.round = e.round;
  s.slot = e.slot;
  s.byButton = e.byButton ? 1 : 0;
  s.code = e.type == yj::EventType::Error ? errorIndex(e.text) : 0;
  s.seq = e.seq;
  s.atS = static_cast<uint32_t>(e.atS);
  s.days = static_cast<int32_t>(yj::daysFromCivil(e.date));
  s.minutes = e.minutes;
  return s;
}

yj::Event Store::fromSaved(const Saved& s) {
  yj::Event e;
  memcpy(e.bootId, s.bootId, sizeof e.bootId);
  e.bootId[sizeof e.bootId - 1] = '\0';
  e.type = static_cast<yj::EventType>(s.type);
  e.round = s.round;
  e.slot = s.slot;
  e.byButton = s.byButton != 0;
  e.seq = s.seq;
  e.atS = s.atS;
  e.date = yj::civilFromDays(s.days);
  e.minutes = s.minutes;
  if (e.type == yj::EventType::Error) snprintf(e.text, sizeof e.text, "%s", ERROR_CODES[s.code < ERROR_CODE_COUNT ? s.code : 0]);
  return e;
}

// Called with the lock held.
void Store::saveChunk(size_t index) {
  size_t first = index - index % CHUNK;
  Saved buf[CHUNK];
  for (size_t i = 0; i < CHUNK; i++) buf[i] = toSaved(queue_[first + i]);
  char key[8];
  snprintf(key, sizeof key, "ev%u", static_cast<unsigned>(first / CHUNK));
  prefs_.putBytes(key, buf, sizeof buf);
}

void Store::saveHead() {
  prefs_.putUShort("qh", static_cast<uint16_t>(head_));
  prefs_.putUShort("qn", static_cast<uint16_t>(count_));
}

// Reads the ring back after a power cut. pair_confirmed entries are left out (see push), so the ring is
// compacted and written again only when one was found.
void Store::loadQueue() {
  size_t head = prefs_.getUShort("qh", 0), count = prefs_.getUShort("qn", 0);
  if (head >= EVENT_QUEUE_MAX || count > EVENT_QUEUE_MAX) return;
  static yj::Event loaded[EVENT_QUEUE_MAX];
  for (size_t k = 0; k < EVENT_QUEUE_MAX / CHUNK; k++) {
    Saved buf[CHUNK];
    char key[8];
    snprintf(key, sizeof key, "ev%u", static_cast<unsigned>(k));
    if (prefs_.getBytesLength(key) != sizeof buf) continue;
    prefs_.getBytes(key, buf, sizeof buf);
    for (size_t i = 0; i < CHUNK; i++) loaded[k * CHUNK + i] = fromSaved(buf[i]);
  }
  size_t kept = 0;
  for (size_t i = 0; i < count; i++) {
    const yj::Event& e = loaded[(head + i) % EVENT_QUEUE_MAX];
    if (e.type != yj::EventType::PairConfirmed && static_cast<uint8_t>(e.type) <= static_cast<uint8_t>(yj::EventType::Error)) {
      queue_[kept++] = e;
    }
  }
  head_ = 0;
  count_ = kept;
  if (kept == count && head == 0) return;
  for (size_t k = 0; k < EVENT_QUEUE_MAX; k += CHUNK) saveChunk(k);
  saveHead();
}
