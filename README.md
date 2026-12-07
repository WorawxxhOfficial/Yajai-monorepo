# Yajai-monorepo

ยาใจ (YaJai) — เครื่องจ่ายยาอัตโนมัติที่ทำงานคู่กับแอปมือถือและ LINE ครอบครัว
โครงงานนักเรียน ม.4 · งานศิลปหัตถกรรมนักเรียน

## โครงสร้าง

```
apps/
  web-prototype/   เว็บโชว์ต้นแบบ (React + TypeScript + Vite + three.js)
                   หน้าแรก: Exploded View ของตัวเครื่อง แยกชิ้นส่วน + จำลองการจ่ายยา
  web-app/         เว็บแอป (PWA) ฝั่งผู้ดูแล · ต่อ API จริง (build ด้วย VITE_DEMO=1 ได้เวอร์ชันข้อมูลจำลอง)
packages/
  contract/        zod schema ของ API และโปรโตคอลเครื่อง, รหัส error, ตารางสิทธิ์
  domain/          กติกาทั้งหมดของ BRD หัวข้อ 4: เวลารอบ ขั้นแจ้งเตือน เลื่อนเตือน รับเรื่อง แจ้งด่วน ช่องยา สถิติ (มีเทสต์)
```

`services/api` คือ API (Fastify + Postgres) · แผนถัดไปตาม `docs/BRD.md` หัวข้อ 7.2 และ 14: `firmware/yajai-online`, `deploy/`

## เอกสาร

- [`docs/BRD.md`](docs/BRD.md) ความต้องการของระบบทั้งหมด (แหล่งความจริงของพฤติกรรม)
- [`AGENTS.md`](AGENTS.md) กฎการเขียนโค้ดสำหรับคนและ AI (No Bad Seed)
- [`docs/prompts/build-yajai.md`](docs/prompts/build-yajai.md) prompt สำหรับให้ Claude Code สร้างระบบต่อทีละเฟส

## เริ่มใช้งาน

ต้องมี Node 20 ขึ้นไป และ pnpm (`corepack enable` จะติดตั้ง pnpm ตามเวอร์ชันที่กำหนดไว้ใน `package.json`)

```bash
pnpm install
pnpm dev          # เปิดเว็บต้นแบบที่ http://localhost:5173
pnpm dev:app      # เปิดเว็บแอปผู้ดูแลที่ http://localhost:5180
pnpm test         # รัน unit test ของกติกา
pnpm lint         # ตรวจรูปแบบโค้ด
pnpm check        # lint + typecheck + test + build (รันก่อน commit ทุกครั้ง)
pnpm build        # typecheck + build ทุกแอป
pnpm preview      # เปิดไฟล์ที่ build แล้ว
```

## Web prototype · Exploded View

- ตัวเครื่อง 3D สร้างจากขนาดในเอกสารเสนอโครงงาน v1.0 (หน่วยในฉาก: 1 = 10 mm)
- ข้อมูลชิ้นส่วนทั้ง 11 ชิ้นอยู่ที่ `apps/web-prototype/src/exploded/parts.ts` แก้คำอธิบายหรือสเปกได้ที่ไฟล์นี้ไฟล์เดียว
- โมเดลและแอนิเมชันอยู่ที่ `DeviceScene.ts` ส่วนวัสดุอยู่ที่ `materials.ts`
- ฟอนต์: Inter (ตัวอักษรละติน) + Anuphan (ตัวอักษรไทย) โหลดจากแพ็กเกจ ไม่ต้องต่อเน็ต

## Web app · ฝั่งผู้ดูแล (PWA)

- หน้าจอ: ภาพรวม, รายละเอียดรอบ (ยืนยันแทน / เลื่อนเตือน / ข้ามรอบ), แจ้งด่วนพลาด 2 รอบติด, ตารางยา + ถาด 7×4,
  เพิ่ม/แก้ยา, เติมยาทีละช่อง, ประวัติ 7 วัน, ตั้งค่า
- ข้อมูลจำลองเก็บใน localStorage และสร้างใหม่ทุกวัน ปุ่ม “เวลาจำลอง” ด้านบนใช้กระโดดไปช่วงที่น่าสนใจ
  (12:22 = รอบกลางวันกำลังเตือน, 21:05 = พลาด 2 รอบติดเกิดแจ้งด่วน)
- สถานะทุกอย่างคำนวณจาก `packages/domain` ไม่มีการเขียนสถานะตายตัวในหน้าจอ
- Deploy บน Vercel: สร้างโปรเจกต์ใหม่ ตั้ง Root Directory = `apps/web-app` (ใช้ `apps/web-app/vercel.json`)
