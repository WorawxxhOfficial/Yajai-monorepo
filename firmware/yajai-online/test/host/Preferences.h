// In-memory NVS for host tests: survives a new Store object, like NVS survives a power cut.
#pragma once
#include <Arduino.h>

#include <map>
#include <string>
#include <vector>

namespace fake {
inline std::map<std::string, std::vector<uint8_t>>& nvs() {
  static std::map<std::string, std::vector<uint8_t>> m;
  return m;
}
}  // namespace fake

struct Preferences {
  bool begin(const char*, bool) { return true; }
  size_t getBytesLength(const char* k) { auto it = fake::nvs().find(k); return it == fake::nvs().end() ? 0 : it->second.size(); }
  size_t getBytes(const char* k, void* out, size_t n) {
    auto it = fake::nvs().find(k);
    if (it == fake::nvs().end() || it->second.size() > n) return 0;
    memcpy(out, it->second.data(), it->second.size());
    return it->second.size();
  }
  size_t putBytes(const char* k, const void* in, size_t n) {
    auto p = static_cast<const uint8_t*>(in);
    fake::nvs()[k] = std::vector<uint8_t>(p, p + n);
    return n;
  }
  template <typename T> T get(const char* k, T d) {
    T v;
    return getBytes(k, &v, sizeof v) == sizeof v ? v : d;
  }
  template <typename T> size_t put(const char* k, T v) { return putBytes(k, &v, sizeof v); }
  int getInt(const char* k, int d) { return get(k, d); }
  size_t putInt(const char* k, int v) { return put(k, v); }
  uint32_t getUInt(const char* k, uint32_t d) { return get(k, d); }
  size_t putUInt(const char* k, uint32_t v) { return put(k, v); }
  long getLong(const char* k, long d) { return get(k, d); }
  size_t putLong(const char* k, long v) { return put(k, v); }
  uint16_t getUShort(const char* k, uint16_t d) { return get(k, d); }
  size_t putUShort(const char* k, uint16_t v) { return put(k, v); }
  bool remove(const char* k) { return fake::nvs().erase(k) > 0; }
  bool clear() { fake::nvs().clear(); return true; }
};
