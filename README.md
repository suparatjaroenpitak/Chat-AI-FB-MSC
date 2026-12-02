# MSC AI Messenger Automation System

ระบบ AI Sales Agent และ Facebook Messenger Automation สำหรับ **MSC Computer Store** พัฒนาด้วย Next.js App Router, TypeScript Strict Mode, Prisma ORM, PostgreSQL, Redis, BullMQ, Official Meta Graph API v21.0, Multi-Agent AI (8 Agents), RAG Knowledge Base, Visual Chatbot Flow Builder (React Flow) และ Shopee Affiliate Compliance

---

## ความสามารถหลัก

- **Official Meta Messenger Platform API (v21.0)**: Webhook Verification (`GET/POST /api/webhooks/messenger`), Timing-Safe HMAC-SHA256 `X-Hub-Signature-256`, Idempotency & Duplicate Prevention, Self-Echo Filtering, Product Card / Carousel, Quick Replies, Persistent Menu, Typing Indicator, Read Receipt, Multi-Page Support
- **Multi-Agent Architecture (8 Agents)**:
  1. Customer Service Agent
  2. Computer Sales Agent
  3. PC Builder Agent (ตรวจ Compatibility 9 จุด: CPU Socket, BIOS, RAM DDR, Chipset, GPU Clearance, PSU Wattage, Power Connector, Form Factor, Storage Interface)
  4. Product Search Agent
  5. Technical Support Agent
  6. Affiliate Agent (Sub ID ปลอดภัย ไม่มี PSID/PII และส่งลิงก์หน้าเว็บเมื่อช่องทาง Messenger ยังไม่ได้รับอนุญาตจาก Shopee)
  7. Image Analysis Agent
  8. Conversation Router
- **AI Provider Abstraction**: สลับโมเดลได้จาก Admin Dashboard รองรับ Groq, OpenAI, Ollama Local, Gemini, OpenAI-Compatible และ Custom Self-Hosted LLM พร้อม Fallback Provider และ Database-backed Fallback
- **Messaging Policy Engine**: บังคับใช้ 24-hour Standard Messaging Window, Opt-Out, Marketing Consent, Human Handoff Lock, Frequency Limit และ Duplicate Prevention ก่อนส่งทุกข้อความ
- **Admin Dashboard (21 โมดูล + Live Inbox SSE + Visual Flow Builder + Messenger Simulator)**
- **Background Workers (BullMQ + Redis)**: 8 Queues + Dead Letter Queue + Per-Conversation Lock
- **Security & PDPA**: AES-256-GCM Encrypted Token Storage, Prompt Injection Guard, SSRF Protection, RBAC, Audit Logs, PDPA Data Deletion

---

## การติดตั้งและเริ่มต้นใช้งาน

### 1. ตั้งค่า Environment Variables

```bash
cp .env.example .env
```

สร้าง `ENCRYPTION_KEY` (64 hex chars) และ `AUTH_SECRET`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 2. ติดตั้ง Dependencies และรัน Database Migration + Seed

```bash
npm install
npx prisma generate
npx prisma db push
npm run db:seed
```

บัญชีผู้ดูแลเริ่มต้นจาก Seed:
- Email: `admin@msccomputer.co.th`
- Password: `Admin@MSC2026!` (แนะนำเปลี่ยนทันทีหลังติดตั้ง)

### 3. รันระบบในโหมดพัฒนา (Local)

```bash
npm run dev
# รัน Background Workers (แยก Terminal เมื่อใช้งานกับ Redis)
npm run worker:messenger
npm run worker:ai
```

เปิด Admin Dashboard ได้ที่: `http://localhost:3000/admin`

---

## ขั้นตอนการเชื่อมต่อ Facebook Developer App (Step-by-Step)

1. ไปที่ [Meta for Developers](https://developers.facebook.com/) และสร้าง App ประเภท **Business**
2. เพิ่ม Product: **Messenger** และ **Webhooks**
3. ในเมนู **Messenger > Settings > Access Tokens**:
   - เชื่อมต่อ Facebook Page ของ MSC Computer Store
   - คัดลอก **Page ID** และ **Page Access Token**
   - นำไปบันทึกในหน้า **Admin Dashboard > Facebook Page Management** (ระบบจะเข้ารหัสด้วย AES-256-GCM ก่อนเก็บลง PostgreSQL)
4. ตั้งค่า **Webhooks**:
   - Callback URL: `https://your-domain.com/api/webhooks/messenger`
   - Verify Token: ใส่ค่าให้ตรงกับ `META_VERIFY_TOKEN` ใน `.env`
   - กด **Verify and Save**
   - Subscribe Fields: `messages`, `messaging_postbacks`, `message_deliveries`, `message_reads`, `message_echoes`, `messaging_referrals` (และ `feed` สำหรับ Comment Automation)
5. คัดลอก **App Secret** จาก **App Settings > Basic** ไปใส่ใน `META_APP_SECRET`
6. เปิดใช้งานจริงโดยตั้ง `MESSENGER_ENABLED=true` ใน `.env` และเปิดสวิตช์ที่หน้า Page Management

> **หมายเหตุเรื่อง Shopee Affiliate**: ระบบจะส่งลิงก์หน้าสินค้าบนเว็บไซต์ MSC Computer Store (`/products/[slug]`) เป็นค่าเริ่มต้นจนกว่าคุณจะได้รับการอนุมัติช่องทาง Messenger จาก Shopee Affiliate Program และตั้งค่า `SHOPEE_MESSENGER_CHANNEL_APPROVED=true`

---

## การ Deploy ด้วย Docker Compose (Windows Server & Ubuntu Server)

```bash
# เริ่มระบบหลัก (Next.js + PostgreSQL pgvector + Redis + Messenger Worker + AI Worker + Nginx)
docker compose up -d --build

# หากต้องการรัน Ollama Local AI ด้วย
docker compose --profile local-ai up -d --build
```

### Backup & Restore PostgreSQL

```bash
# Backup
docker exec msc_postgres pg_dump -U msc_user msc_store > backup_$(date +%Y%m%d).sql

# Restore
cat backup_20261202.sql | docker exec -i msc_postgres psql -U msc_user -d msc_store
```

---

## การทดสอบ (Automated Testing)

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

> **ข้อจำกัดการทดสอบ**: การทดสอบอัตโนมัติและ Messenger Simulator ทำงานผ่าน `MockMessengerAdapter` ที่แยกจาก `OfficialMetaMessengerClient` อย่างชัดเจน ยังไม่ได้ทดสอบส่งข้อความจริงกับ Facebook Messenger หรือ Shopee Affiliate API จนกว่าจะใส่ Credential จริงที่ได้รับอนุญาต
