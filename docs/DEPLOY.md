# DEPLOY.md: ติดตั้งยาใจบนเซิร์ฟเวอร์

คู่มือนี้ทำตาม BRD หัวข้อ 12.2 และ 13 ใช้กับ VPS Linux หนึ่งเครื่องที่มี Docker เว็บแอป, API, ฐานข้อมูล และ backup ทำงานในเครื่องเดียว ผ่าน `deploy/compose.yml`

| บริการ | ทำอะไร |
|---|---|
| `caddy` | ให้บริการเว็บแอปและ HTTPS (ขอใบรับรอง Let's Encrypt เอง) และส่งต่อ `/api`, `/device`, `/line`, `/healthz` ไปที่ api |
| `api` | Fastify + worker แจ้งเตือน รัน migration เองตอนเริ่ม |
| `postgres` | PostgreSQL 16 ข้อมูลอยู่ใน volume `pgdata` |
| `backup` | `pg_dump` ทุก 24 ชั่วโมง เก็บ 14 วัน ใน volume `backups` |

ทุก container ที่เราสร้างทำงานด้วยผู้ใช้ที่ไม่ใช่ root

## 1. DNS
สร้าง A record (และ AAAA ถ้ามี IPv6) ของโดเมน เช่น `yajai.example.com` ให้ชี้ไปที่ IP ของ VPS
เปิดพอร์ต 80 และ 443 (TCP) และพอร์ต 443 (UDP) ใน firewall ของผู้ให้บริการ VPS
ตรวจด้วย `dig +short yajai.example.com` ว่าได้ IP ของ VPS

## 2. ติดตั้ง Docker
```sh
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER   # ออกจากระบบแล้วเข้าใหม่
docker compose version          # ต้องเป็น v2 ขึ้นไป
```

## 3. Clone
```sh
git clone https://github.com/WorawxxhOfficial/Yajai-monorepo.git yajai
cd yajai/deploy
cp .env.example .env
chmod 600 .env
```

## 4. ตั้งค่า `.env`
ใน `.env.example` แต่ละค่ามีคำอธิบายว่ามาจากไหนและสร้างอย่างไร ค่าที่ต้องสุ่มให้สร้างด้วยคำสั่งต่อไปนี้
```sh
openssl rand -base64 32   # SESSION_SECRET, DATA_ENCRYPTION_KEY, POSTBACK_SIGNING_KEY (สร้างใหม่ทีละค่า)
openssl rand -hex 16      # POSTGRES_PASSWORD
```
สำหรับ Web Push ให้ใส่ `DOMAIN` ก่อน แล้วรันคำสั่งนี้ จากนั้นคัดลอก 3 บรรทัดที่ได้ไปใส่ใน `.env`
```sh
docker compose run --rm --no-deps api node --import tsx scripts/gen-vapid.ts mailto:you@example.com
```
**สำรอง `DATA_ENCRYPTION_KEY` ไว้นอกเซิร์ฟเวอร์ด้วย** โน้ตสุขภาพถูกเข้ารหัสด้วยกุญแจนี้ ถ้ากุญแจหาย backup ก็อ่านโน้ตเหล่านั้นไม่ได้

ส่วนค่า LINE 3 ค่า ดูขั้นที่ 6

## 5. เริ่มระบบ
```sh
docker compose up -d --build
docker compose ps        # api และ postgres ต้องเป็น healthy
docker compose logs -f api
```
ถ้าค่าใน `.env` ขาดหรือผิดรูปแบบ api จะหยุดทำงานและบอกชื่อตัวแปรที่มีปัญหาใน log
ส่วน compose จะไม่ยอมเริ่มเลยถ้าไม่มี `DOMAIN`, `ACME_EMAIL` หรือ `POSTGRES_PASSWORD`

## 6. ตั้ง LINE (BRD 13 ข้อ 1–2)
1. ไปที่ LINE Official Account Manager สร้างบัญชี แล้วเปิด Messaging API
2. ไปที่ LINE Developers console › channel ของบัญชีนั้น แล้วคัดลอก 3 ค่าใส่ `.env`
   - Channel secret → `LINE_CHANNEL_SECRET`
   - Channel access token (long-lived) → `LINE_CHANNEL_ACCESS_TOKEN`
   - Bot basic ID (ขึ้นต้นด้วย @) → `LINE_BOT_BASIC_ID`
3. ตั้งค่าในหน้า Messaging API
   - Webhook URL = `https://<DOMAIN>/line/webhook` แล้วกด **Verify** ต้องได้ Success
   - เปิด **Use webhook**
   - เปิด **Allow bot to join group chats**
   - ปิด **Auto-reply messages** และ **Greeting messages**
4. รัน `docker compose up -d` อีกครั้งเพื่อให้ api อ่านค่าใหม่

## 7. Smoke test
```sh
../scripts/smoke.sh
```
สคริปต์นี้ตรวจ HTTPS, `/healthz`, header ความปลอดภัย (HSTS, CSP) และเว็บแอป
จากนั้นจะสมัครบัญชีชั่วคราว สร้างผู้ใช้ยา จับคู่เครื่องจำลอง แล้วรอให้รอบยาหนึ่งรอบเริ่มเตือนและยืนยันว่ากินแล้ว
ใช้เวลาประมาณ 3 นาที ถ้าผ่านจะจบด้วย `SMOKE OK`
สิ่งที่เหลือในระบบหลังรัน คือบัญชี `smoke-…@smoke.invalid` และเครื่องจำลองที่ยกเลิกการจับคู่แล้ว

บัญชีทดสอบพร้อมข้อมูลตัวอย่าง (รหัสผ่านใส่ตอนรันคำสั่ง ไม่ได้เก็บไว้ที่ไหน):
```sh
docker compose exec -e SEED_URL=http://localhost:3000 -e TEST_EMAIL=wathinee.m@yajai.test -e TEST_PASSWORD='…' \
  api node --import tsx scripts/seed-test-account.ts
```

## 8. ลงทะเบียนเครื่อง (BRD 13 ข้อ 3)
```sh
mkdir -p provisioned
docker compose run --rm --no-deps -v "$PWD/provisioned:/out" \
  -e SERVER_URL="https://$(sed -n 's/^DOMAIN=//p' .env)" \
  api node --import tsx scripts/provision-device.ts --count 3 --out /out
```
คำสั่งนี้ได้ `provisioned/<รหัสเครื่อง>/secrets.h` สำหรับแฟลช firmware และไฟล์ PDF สติกเกอร์ QR ขนาด 40×40 มม.
**ห้าม commit `secrets.h`** (มีอยู่ใน `.gitignore` แล้ว) เมื่อแฟลชเสร็จให้ย้ายไฟล์ไปเก็บที่ปลอดภัย

## 9. ทดสอบกับเครื่องจริง (BRD 13 ข้อ 4)
- [ ] แฟลช firmware ด้วย `secrets.h` ของเครื่องนั้น เครื่องต่อ Wi-Fi ผ่าน AP `YaJai-Setup-xxxx`
- [ ] สแกนสติกเกอร์ QR ด้วยมือถือที่ล็อกอินแล้ว แล้วกดปุ่มบนเครื่องภายใน 60 วินาที ต้องขึ้นว่า "จับคู่เครื่องสำเร็จแล้ว"
- [ ] หน้าตั้งค่า › เครื่องจ่ายยา ต้องแสดงสถานะออนไลน์ แล้วกด "ทดสอบเสียง" เครื่องต้องมีเสียง
- [ ] เติมยาด้วย wizard ให้ครบ 28 ช่อง
- [ ] ตั้งเวลารอบหนึ่งให้เป็นอีก 5 นาที เมื่อถึงเวลา เครื่องต้องเตือนและแอปต้องแสดงว่ารอบนั้นกำลังเตือน
- [ ] กดปุ่มบนเครื่อง ยาต้องออกมาที่ถาด และแอปต้องบันทึกว่ากินแล้ว
- [ ] ผูก LINE ส่วนตัวด้วยรหัสในแอป และเพิ่มบอทเข้ากลุ่มด้วย `ผูก <รหัส>` แล้วปล่อยให้รอบหนึ่งเลยเวลา ต้องได้ข้อความตามลำดับขั้นการแจ้งเตือน

## 10. Backup และ restore
backup ทำงานเองทุก 24 ชั่วโมง ไฟล์อยู่ใน volume `backups`
```sh
docker compose exec backup /backup/backup.sh once          # สั่ง backup ทันที
docker compose exec backup ls -l /backups                  # ดูรายการไฟล์
docker compose cp backup:/backups ./backups-copy           # คัดลอกออกมาเก็บนอกเซิร์ฟเวอร์
```
วิธี restore (ข้อมูลในฐานข้อมูลตอนนี้จะถูกแทนที่ด้วยข้อมูลใน backup ทั้งหมด):
```sh
docker compose stop api
docker compose exec backup /backup/restore.sh /backups/yajai-YYYYMMDD-HHMMSS.dump
docker compose start api
curl -fsS https://<DOMAIN>/readyz
```
ถ้า backup มาจากเครื่องอื่น ให้คัดลอกเข้า volume ก่อนด้วย `docker compose cp ./file.dump backup:/backups/`

ขั้นตอนนี้ทดสอบแล้วบนเครื่องว่างเมื่อ 2026-12-07 ดังนี้ สร้างบัญชีทดสอบ → backup → ลบผู้ใช้ยาทั้งหมด → restore
ผลคือผู้ใช้ยา 1 คนและยา 4 รายการกลับมาครบ และ `/readyz` ตอบ `migrations: current`

## 11. อัปเดตเวอร์ชัน
```sh
cd yajai && git pull
cd deploy
docker compose exec backup /backup/backup.sh once     # backup ก่อนทุกครั้ง
docker compose up -d --build
docker compose ps && ../scripts/smoke.sh
```
api จะรัน migration ใหม่เองตอนเริ่ม ถ้าอัปเดตแล้วมีปัญหา ให้ `git checkout <เวอร์ชันก่อน>`
แล้วรัน `docker compose up -d --build` จากนั้น restore จาก backup ที่ทำไว้ก่อนอัปเดต

## งานประจำของผู้ดูแลระบบ
```sh
docker compose exec api node --import tsx scripts/ops.ts reset-password someone@example.com   # ลิงก์ตั้งรหัสใหม่ อายุ 60 นาที
docker compose exec api node --import tsx scripts/ops.ts list-devices
docker compose exec api node --import tsx scripts/ops.ts export-patient <patientId> > export.json
```
