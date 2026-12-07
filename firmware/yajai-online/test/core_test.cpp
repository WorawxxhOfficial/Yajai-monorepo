// Host build of yajai_core for the protocol check (services/api/scripts/firmware-check.ts).
// Reads one case per line on stdin and answers one line each:
//   slot <cycleStart> <date> <round>            → slot number, 0 when outside the cycle
//   steps <position>                            → absolute steps
//   passed <from> <to> <28 digits of pills> <doneMask> → slots sent to the bin on the way, or -
//   turn                                        → sum of stepsToNext over a full turn
//   phase <startEpochS> <closeAfterMin> <nowS>   → upcoming | open | closed
//   sound <start> <now> <repeat> <silence> <night 0|1> <snoozedUntil> → 0 | 1
//   bkk <epochS>                                → <YYYY-MM-DD> <minuteOfDay>
//   epoch <YYYY-MM-DD> <HH:MM>                  → epoch seconds
//   night <HH:MM> <start HH:MM> <end HH:MM>     → 0 | 1
//   event <type> <bootId> <seq> <atS> <date> <round> <slot> <byButton> <minutes> <text>  → JSON
//   instant <ISO>                               → epoch seconds, or bad
//   status <fw> <slot> <tray 0|1> <rssi> <uptime> <configVersion> → JSON
#include <cstdio>
#include <cstring>
#include <iostream>
#include <sstream>
#include <string>

#include "../yajai_core.h"

using namespace yj;

static Date date(const std::string& s) {
  Date d;
  if (!parseDate(s.c_str(), d)) {
    std::cerr << "bad date " << s << "\n";
    std::exit(2);
  }
  return d;
}

static EventType typeOf(const std::string& name) {
  for (int i = 0; i <= static_cast<int>(EventType::Error); i++) {
    auto t = static_cast<EventType>(i);
    if (name == eventTypeName(t)) return t;
  }
  std::cerr << "bad event type " << name << "\n";
  std::exit(2);
}

int main() {
  std::string line;
  while (std::getline(std::cin, line)) {
    std::istringstream in(line);
    std::string cmd;
    in >> cmd;
    if (cmd == "slot") {
      std::string a, b, r;
      in >> a >> b >> r;
      std::cout << slotOfRound(date(a), date(b), roundFromKey(r.c_str())) << "\n";
    } else if (cmd == "steps") {
      int p;
      in >> p;
      std::cout << stepsAt(p) << "\n";
    } else if (cmd == "passed") {
      int from, to;
      std::string digits;
      unsigned long mask;
      in >> from >> to >> digits >> mask;
      uint8_t pills[SLOTS] = {0};
      for (int i = 0; i < SLOTS && i < static_cast<int>(digits.size()); i++) pills[i] = static_cast<uint8_t>(digits[i] - '0');
      int out[SLOTS];
      int n = slotsPassed(from, to, pills, static_cast<uint32_t>(mask), out);
      if (n == 0) std::cout << "-";
      for (int i = 0; i < n; i++) std::cout << (i ? "," : "") << out[i];
      std::cout << "\n";
    } else if (cmd == "turn") {
      long sum = 0;
      for (int p = 0; p < POSITIONS; p++) sum += stepsToNext(p);
      std::cout << sum << "\n";
    } else if (cmd == "phase") {
      long long s, now;
      int close;
      in >> s >> close >> now;
      Phase ph = roundPhase(s, close, now);
      std::cout << (ph == Phase::Upcoming ? "upcoming" : ph == Phase::Open ? "open" : "closed") << "\n";
    } else if (cmd == "sound") {
      long long s, now, snooze;
      int rep, sil, night;
      in >> s >> now >> rep >> sil >> night >> snooze;
      std::cout << (soundDue(s, now, rep, sil, night != 0, snooze) ? 1 : 0) << "\n";
    } else if (cmd == "bkk") {
      long long e;
      in >> e;
      char d[11];
      formatDate(bangkokDate(e), d);
      std::cout << d << " " << bangkokMinute(e) << "\n";
    } else if (cmd == "epoch") {
      std::string d, t;
      in >> d >> t;
      std::cout << bangkokEpoch(date(d), parseClock(t.c_str())) << "\n";
    } else if (cmd == "night") {
      std::string m, s, e;
      in >> m >> s >> e;
      std::cout << (inNight(parseClock(m.c_str()), parseClock(s.c_str()), parseClock(e.c_str())) ? 1 : 0) << "\n";
    } else if (cmd == "event") {
      Event e;
      std::string type, boot, d, r, text;
      unsigned long seq;
      long long at;
      unsigned slot, by, minutes;
      in >> type >> boot >> seq >> at >> d >> r >> slot >> by >> minutes >> text;
      e.type = typeOf(type);
      snprintf(e.bootId, sizeof e.bootId, "%s", boot.c_str());
      e.seq = seq;
      e.atS = at;
      e.date = date(d);
      e.round = static_cast<uint8_t>(roundFromKey(r.c_str()));
      e.slot = static_cast<uint8_t>(slot);
      e.byButton = by != 0;
      e.minutes = static_cast<uint16_t>(minutes);
      snprintf(e.text, sizeof e.text, "%s", text == "-" ? "" : text.c_str());
      char out[400];
      std::cout << (encodeEvent(e, out, sizeof out) < 0 ? "OVERFLOW" : out) << "\n";
    } else if (cmd == "instant") {
      std::string iso;
      in >> iso;
      int64_t e = 0;
      if (parseInstant(iso.c_str(), e)) std::cout << static_cast<long long>(e) << "\n";
      else std::cout << "bad\n";
    } else if (cmd == "status") {
      std::string fw;
      int slot, tray, rssi;
      unsigned long up, ver;
      in >> fw >> slot >> tray >> rssi >> up >> ver;
      char out[300];
      std::cout << (encodeStatus(fw.c_str(), slot, tray != 0, rssi, up, ver, out, sizeof out) < 0 ? "OVERFLOW" : out) << "\n";
    } else if (!cmd.empty()) {
      std::cerr << "unknown case " << cmd << "\n";
      return 2;
    }
  }
  return 0;
}
