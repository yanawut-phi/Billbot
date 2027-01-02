# สถาปัตยกรรม

ปรับล่าสุด 2 ม.ค. 2570 หลังเพิ่มปุ่มบันทึกใต้อีเมลธนาคารและกฎบัญชีออม วิธีติดตั้งและใช้งานอยู่ใน [README](../README.md)

## ภาพรวม

ระบบของผู้ใช้คนเดียว ส่งรูปสลิปใน Discord บอทให้ Gemini อ่าน บันทึกลง PostgreSQL แล้วดูบนเว็บ เว็บดูได้อย่างเดียว การแก้ไขและลบทำใน Discord

```mermaid
flowchart LR
  owner([เจ้าของ]) -->|ส่งสลิป กดปุ่ม| discord[Discord]
  owner -->|ดูสรุป| web[เว็บ Next.js]
  gmail[Gmail ของเจ้าของ] -->|Apps Script ทุก 10 นาที| discord
  discord <-->|gateway และ REST| bot[บอท Node.js]
  bot -->|รูปสลิป| gemini[Gemini API]
  bot -->|อ่านและเขียน| db[(PostgreSQL)]
  web -->|อ่านรายการ จดการล็อกอิน| db
```

| ส่วน | เทคโนโลยี (จาก `package.json`) | รันที่ |
|---|---|---|
| บอท | Node 26, tsx, discord.js 14 | คอมของเจ้าของ หรือ Railway ด้วย `Dockerfile` |
| อ่านสลิป | @google/genai 3, `gemini-3.5-flash-lite` | Google |
| อ่าน QR บนสลิป | jsqr 1.4 หา QR, sharp 0.35 เปิดรูป (มากับ Next.js อยู่แล้ว) | เครื่องเดียวกับบอท |
| เว็บ | Next.js 16 (App Router), React 19 | Vercel ภูมิภาค `sin1` |
| ฐานข้อมูล | PostgreSQL ผ่าน postgres.js และ Drizzle | Neon |
| เทสต์ | Vitest 5, PGlite (Postgres ในหน่วยความจำ) | ในเครื่อง |

```mermaid
flowchart TB
  subgraph pc[คอมของเจ้าของ หรือ Railway]
    bot[บอท ทีละตัว]
    env1[.env หรือ Variables]
  end
  subgraph vercel[Vercel sin1]
    web[Next.js functions]
    env2[DATABASE_URL, WEB_PASSWORD, SESSION_SECRET]
  end
  subgraph neon[Neon]
    db[(PostgreSQL ผ่าน pooler)]
  end
  bot --> db
  web --> db
```

บอทและเว็บไม่เรียกหากัน ใช้ฐานข้อมูลร่วมกันเท่านั้น

## โมดูล

```mermaid
flowchart TB
  index[bot/index] --> config[bot/config]
  config --> accounts[lib/mail/accounts]
  accounts --> banks
  index --> bot[bot/app]
  index --> rest[bot/rest]
  bot --> inbox[bot/inbox]
  bot --> handlers[bot/handlers]
  bot --> rooms[bot/rooms]
  bot --> clock[bot/summary-clock]
  clock --> rooms
  rooms --> ui
  clock --> summary[bot/summary]
  clock --> weekly[bot/weekly-backup]
  weekly --> backup
  clock --> chart
  summary --> overview
  summary --> state[lib/state]
  clock --> remind[bot/recurring-reminder]
  clock --> mailreport[bot/mail-report]
  mailreport --> ui
  mailreport --> match[lib/mail/match]
  mailreport --> state
  match --> tx
  match --> banks[lib/mail/banks]
  match --> client
  inter --> recur[bot/recurring]
  inter --> remind
  recur --> ui
  recur --> recurring[lib/recurring]
  remind --> ui
  remind --> rounds[lib/recurring-rounds]
  rounds --> recurring
  rounds --> match
  rounds --> tx
  bot --> budget[bot/budget]
  summary --> budget
  summary --> chart[bot/chart]
  budget --> budgets[lib/budgets]
  summary --> budgets
  budgets --> client
  inbox --> state
  state --> client
  handlers --> flow[bot/slip-flow]
  handlers --> mailflow[bot/mail-flow]
  flow --> messages[bot/messages]
  mailflow --> messages
  mailflow --> source[bot/mail-source]
  mailflow --> alive[bot/mail-alive]
  mailflow --> mailmsg[bot/mail-message]
  mailflow --> mailfile[lib/mail/file]
  mailflow --> store[lib/mail/store]
  mailflow --> split[lib/mail/split]
  split --> check[lib/mail/check]
  store --> split
  mailflow --> plan[lib/mail/plan]
  mailflow --> record[lib/mail/record]
  inter --> mailsave[bot/mail-save]
  inter --> retry[bot/retry]
  retry --> flow
  flow --> question[bot/slip-question]
  inter --> question
  mailsave --> record
  mailsave --> mailmsg
  record --> plan
  plan --> match
  plan --> accounts
  plan --> memory
  plan --> tx
  plan --> rounds
  ingest --> match
  ingest --> record
  ingest --> similar[lib/similar]
  manual --> similar
  similar --> rounds
  similar --> match
  mailmsg --> txline[bot/tx-line]
  mailmsg --> plan
  remind --> txline
  mailreport --> accounts
  mailmsg --> accounts
  mailmsg --> ui
  clock --> alive
  alive --> state
  store --> accounts
  store --> client
  check --> banks
  handlers --> inter[bot/interactions]
  bot --> slipcmd[bot/slip-command]
  inter --> slipcmd
  slipcmd --> flow
  slipcmd --> tx
  inter --> edit[bot/edit]
  edit --> ui
  edit --> tx
  inter --> flow
  inter --> manual[bot/manual]
  inter --> budget
  manual --> ui
  manual --> tx
  manual --> overview
  inter --> ui[bot/ui]
  flow --> ui
  inter --> cid[bot/custom-id]
  ui --> cid
  flow --> ingest[lib/slips/ingest]
  flow --> gemini[lib/gemini]
  index --> read[lib/slips/read]
  index --> qr[lib/slips/qr]
  qr --> read
  ingest --> memory[lib/category-memory]
  edit --> memory
  memory --> state
  ingest --> state
  read --> gemini
  inter --> tx[lib/transactions]
  ingest --> names[lib/slips/names]
  ingest --> tx
  ingest --> client[lib/db/client และ schema]
  tx --> client
  inbox --> client
  pages[app/page, app/transactions] --> session[lib/session]
  pages --> tx
  pages --> overview[lib/overview]
  pages --> budgets
  overview --> client
  overview --> balance[lib/balance]
  session --> auth[lib/auth]
  pages --> sections[app/overview]
  sections --> budgets
  sections --> overview
  actions[app/actions] --> auth
  scripts[scripts/export, restore และ test-restore] --> backup[lib/backup]
  backup --> client
  auth --> client
```

แผนภาพละโมดูลพื้นฐาน (`categories`, `dates`, `money`, `text`) `periods`, `chart`, `errors` และ `bot/queue` ไว้ รวมถึงเส้นที่ใช้แค่ชนิดข้อมูลหรือค่าคงที่ วัดด้วย madge: 71 โมดูลใน `app`, `bot` และ `lib` ไม่มี circular dependency และไม่มีเส้นที่ผิดกฎการพึ่งพาด้านล่าง

| โมดูล | หน้าที่ |
|---|---|
| `bot/index.ts` | จุดเริ่ม: อ่าน config สร้าง client และเรียก `createBot` |
| `bot/app.ts` | เริ่มและหยุดบอท ต่อ event ของ Discord |
| `bot/rooms.ts` | หาห้องที่ตั้งไว้ ตรวจสิทธิ์ของบอทในห้อง และดูว่ามีคนอื่นเห็นห้องไหม ตอนเปิดบอทเตือนเรื่องห้องสลิปใน log |
| `bot/summary-clock.ts` | ดูนาฬิกา แล้วสั่งส่งสรุปเมื่อครบวัน เดือน และปี ส่งไฟล์สำรอง เตือนรายการประจำ และส่งรายงานเทียบอีเมล งานที่พลาดไม่หยุดงานอื่น |
| `bot/weekly-backup.ts` | ส่งไฟล์สำรองเข้าห้องสรุปสัปดาห์ละครั้ง หรือบอกเหตุผลที่ส่งไม่ได้ |
| `bot/slip-flow.ts` | จากรูปจนได้คำตอบ: ดาวน์โหลด อ่าน บันทึก ตอบ |
| `bot/interactions.ts` | ตรวจว่าเป็นเจ้าของ แจกคำสั่งไปให้ไฟล์ของแต่ละคำสั่ง และทำงานตามปุ่มของรายการ |
| `bot/slip-command.ts` | คำสั่ง `/slip` |
| `bot/edit.ts` | ตรวจและบันทึกค่าจากหน้าต่างแก้ไข |
| `bot/manual.ts` | `/income` และ `/expense` บันทึกเงินที่ไม่มีสลิปและเงินที่มีอยู่เดิม และบอกถ้ามีรายการคล้ายกันอยู่แล้ว |
| `bot/chart.ts` | วาดกราฟแท่งเป็น PNG ให้ข้อความสรุป |
| `bot/budget.ts` | คำสั่ง `/budget` และข้อความเตือนงบ |
| `bot/recurring.ts` | คำสั่ง `/recurring` |
| `bot/recurring-reminder.ts` | ข้อความเตือนรายการประจำ และปุ่มบันทึก ซึ่งถามก่อนถ้าอาจบันทึกไว้แล้ว |
| `bot/mail-report.ts` | รายงานหลังแปดโมงเช้าว่ารายการไหนในอีเมลยังไม่ได้บันทึก ไม่ส่งอะไรจนกว่าจะมีอีเมลในระบบ |
| `bot/mail-source.ts` | ตัดสินว่าข้อความไหนมาจากสคริปต์ รับเฉพาะ webhook ที่ตั้งไว้ในห้องสลิป และเตือนใน log เมื่อ id ไม่ตรง |
| `bot/mail-flow.ts` | จากไฟล์อีเมลในห้องสลิปจนได้คำตอบ จำผลลง `bank_mails` และอ่านฉบับที่ค้าง ไม่แก้รายการเงิน |
| `bot/mail-message.ts` | ข้อความบอกว่าอ่านอะไรได้จากอีเมล และปุ่มบันทึกของรายการที่ยังไม่มีในระบบ |
| `bot/mail-save.ts` | ปุ่มบันทึกใต้อีเมล ถามก่อนถ้าอาจบันทึกไว้แล้ว |
| `bot/retry.ts` | ปุ่มอ่านใหม่ใต้สลิปและอีเมล และปุ่มบันทึกแยก |
| `bot/slip-question.ts` | คำถามว่าสลิปซ้ำกับรายการเดิมไหม และเก็บคำถามไว้เมื่อแก้หรือลบรายการเดิมใต้คำถามนั้น |
| `bot/tx-line.ts` | รายการหรืออีเมลหนึ่งในบรรทัดเดียว ใช้ในคำเตือนว่าอาจซ้ำ |
| `bot/mail-alive.ts` | จำว่าได้ยินจากสคริปต์ใน Google เมื่อไร และเตือนเมื่อเงียบเกิน 26 ชั่วโมง |
| `bot/messages.ts` | โหลดไฟล์จาก Discord และตอบกลับ ใช้ร่วมกันระหว่างสลิปกับอีเมล |
| `bot/custom-id.ts` | สร้างและแกะ id ของปุ่มที่เดียว |
| `bot/handlers.ts` | ประกอบ `slip-flow`, `mail-flow` และ `interactions` ข้อความจาก webhook ของสคริปต์ไปที่อีเมล ที่เหลือไปที่สลิป |
| `bot/inbox.ts` | อ่านข้อความในห้องตามลำดับ จำตำแหน่ง และลองใหม่เมื่อพลาด |
| `bot/summary.ts` | สร้างข้อความสรุป และส่งของทุกช่วงที่จบแล้วแต่ยังไม่ได้ส่ง |
| `bot/queue.ts` | ให้งานอ่านสลิปและส่งสรุปทำทีละงาน |
| `bot/rest.ts` | ส่งคำขอถึง Discord โดยให้เพดานเวลาครอบคลุมทั้งคำตอบ |
| `bot/ui.ts` | สร้างข้อความ ปุ่ม และหน้าต่างแก้ไข |
| `lib/slips/ingest.ts` | กฎการบันทึก: วันที่ ยอด สลิปซ้ำ ถามก่อนถ้าบันทึกจากทางอื่นไว้แล้ว และผูกกับอีเมลที่แจ้งไว้แล้ว |
| `lib/slips/read.ts` | คำสั่งให้ AI อ่านสลิป และตรวจรูปแบบคำตอบ |
| `lib/gemini.ts` | เรียก Gemini ให้ตอบเป็น JSON พร้อมเพดานเวลาและการลองซ้ำ และแปล error เป็นข้อความที่เจ้าของแก้เองได้ ใช้ร่วมกันระหว่างสลิปกับอีเมล |
| `lib/mail/read.ts` | คำสั่งให้ AI อ่านอีเมลธนาคาร ดู [แบบ](BANK_EMAIL_DESIGN.md) |
| `lib/mail/file.ts` | แยกหัวกับเนื้อหาของไฟล์ที่ `scripts/gmail/Code.gs` ส่งมา |
| `lib/mail/split.ts` | แยกอีเมลที่มีหลายรายการ แล้วอ่านทีละรายการ |
| `lib/mail/check.ts` | เทียบคำตอบของ AI กับข้อความในอีเมล ยอดหรือทิศทางที่ยืนยันไม่ได้ไม่คืนเป็นรายการ |
| `lib/mail/banks.ts` | รายชื่อธนาคาร: โดเมนของผู้ส่ง และชื่อแบบเต็มกับแบบย่อ เพิ่มธนาคารที่ไฟล์นี้ |
| `lib/mail/accounts.ts` | อ่าน `OWN_ACCOUNTS` บอกว่าบัญชีไหนเป็นของเจ้าของและเป็นบัญชีใช้จ่ายหรือออม และจัดประเภทรายการจากอีเมล |
| `lib/slips/qr.ts` | หา QR ในรูป ตรวจตัวตรวจ และแกะเลขอ้างอิง ทำไปพร้อมกับที่ AI อ่าน |
| `lib/mail/store.ts` | จำผลอ่านของอีเมลแต่ละฉบับลง `bank_mails` ฉบับที่มีหลายรายการใช้หลายแถว |
| `lib/mail/match.ts` | หาว่าอีเมลฉบับไหนเป็นรายการเดียวกับรายการไหนในระบบ อ่านอย่างเดียว |
| `lib/mail/plan.ts` | ดูว่าถ้าบันทึกจากอีเมลจะเกิดอะไร: มีในระบบแล้วหรือยัง เป็นการโอนระหว่างบัญชีตัวเองหรือไม่ และใช้หมวดไหน อ่านอย่างเดียว |
| `lib/mail/record.ts` | บันทึกรายการจากอีเมลตามที่ `plan.ts` บอก |
| `lib/slips/names.ts` | เทียบชื่อเพื่อแยกรายรับกับรายจ่าย |
| `lib/transactions.ts` | query ของรายการ |
| `lib/overview.ts` | ยอดรวม หมวดหมู่ และค่าในกราฟของวัน เดือน หรือปี |
| `lib/budgets.ts` | งบต่อหมวด ยอดที่ใช้ไป และจำว่าเตือนถึงระดับไหนแล้ว |
| `lib/recurring.ts` | รายการประจำที่ตั้งไว้ และวันครบกำหนด |
| `lib/recurring-rounds.ts` | หาว่ารอบไหนครบกำหนดแล้วยังไม่มีในระบบ มีอะไรที่อาจเป็นการจ่ายของรอบนั้น และบันทึกของรอบ |
| `lib/similar.ts` | หารายการที่อาจเป็นเงินก้อนเดียวกัน ใช้กับสลิปและที่พิมพ์เอง ส่วนอีเมลใช้ `lib/mail/plan.ts` |
| `lib/category-memory.ts` | จำและเรียกหมวดที่เจ้าของแก้ให้ผู้รับแต่ละชื่อ |
| `lib/state.ts` | จำและอ่านค่าของบอทในตาราง `bot_state` และดูว่าบอทเงียบไปตั้งแต่วันไหน |
| `lib/balance.ts` | คงเหลือกับเงินออมสะสม และการดึงเงินออมมาชดเชย |
| `lib/categories.ts` | ประเภท หมวดหมู่ และหมวดไหนเปลี่ยนเงินก้อนไหน |
| `lib/periods.ts` | รูปแบบของช่วงเวลา การเลื่อนช่วง และช่วงไหนจบแล้ว |
| `lib/chart.ts` | เส้นบอกค่าของแกนกราฟ |
| `lib/errors.ts` | แปลง error เป็นข้อความ log ที่ไม่มีข้อมูลบนสลิป |
| `lib/csv.ts` | แปลงรายการเป็น CSV ที่เปิดใน Excel ได้ปลอดภัย |
| `lib/backup.ts` | อ่านทุกตารางไว้สำรอง ตรวจไฟล์ และกู้ลงฐานข้อมูลว่าง |
| `lib/auth.ts`, `lib/session.ts` | รหัสผ่าน จำกัดการเดา และคุกกี้ |
| `app/page.tsx`, `app/transactions/` | หน้าภาพรวมและหน้ารายการ |
| `app/overview/` | ส่วนต่างๆ ของหน้าภาพรวม: แถบช่วงเวลา การ์ดตัวเลข งบ หมวดที่จ่าย และตารางสรุป |
| `app/trend.tsx`, `app/period-picker.tsx` | กราฟหลักและตัวเลือกช่วงเวลา (ทำงานในเบราว์เซอร์) |
| `app/graphics.tsx`, `app/icons.tsx` | วงกลมหมวดหมู่ เส้นแนวโน้ม ไอคอน และสีของหมวด |
| `scripts/` | สร้างตาราง สำรอง กู้ และซ้อมกู้ข้อมูล ลองอ่านสลิป และเว็บตัวอย่าง |

### กฎการพึ่งพา

- `bot/` และ `app/` เรียก `lib/` ได้ แต่ `lib/` ห้ามเรียกกลับ และ `bot/` กับ `app/` ห้ามเรียกกัน
- `app/` และ `lib/` ห้ามเรียก `scripts/` และ `tests/` ด้วย เพราะ `.vercelignore` ไม่ส่งสองโฟลเดอร์นี้กับ `bot/` ขึ้น Vercel
- ไม่มีไฟล์ที่เรียกกันวน รวมถึงการอ้างชนิดข้อมูล
- `lib/session.ts` ใช้ API ของ Next จึงใช้ได้เฉพาะจาก `app/`
- ทุกหน้าที่แสดงข้อมูลต้องเรียก `requireSession()` ก่อนอ่านฐานข้อมูล `npm run test:web` หาหน้าใหม่เองและไม่ผ่านถ้าลืม
- งานในคิวของบอทต้องมีเพดานเวลาที่รวมการอ่านเนื้อคำตอบ เพราะงานเดียวที่ค้างทำให้บอทเงียบทั้งตัว
- log ผ่าน `describeError()` เสมอ ห้ามพิมพ์ error ทั้งก้อน เพราะมีชื่อและยอดเงินติดมา

## การไหลของข้อมูล

```mermaid
sequenceDiagram
  actor O as เจ้าของ
  participant D as Discord
  participant I as Inbox และ SerialQueue
  participant H as slip-flow
  participant G as Gemini
  participant P as PostgreSQL
  O->>D: ส่งรูปสลิป
  D->>I: MessageCreate
  I->>P: อ่านตำแหน่งล่าสุดและ active_instance
  I->>D: ดึงข้อความหลังตำแหน่งนั้น
  I->>H: processMessage ทีละข้อความ
  H->>P: รูปนี้เคยอ่านหรือยัง
  H->>G: รูปและ JSON schema
  G-->>H: ข้อมูลบนสลิป
  H->>P: transaction จองรูป ตรวจซ้ำ บันทึก
  H->>D: ตอบสรุปพร้อมปุ่ม
  I->>P: เลื่อนตำแหน่ง
```

ถ้าขั้นใดพลาด ตำแหน่งจะไม่เลื่อน รอบถัดไปจึงทำข้อความเดิมซ้ำ โดยไม่บันทึกซ้ำเพราะจองรูปไว้แล้ว รูปที่ AI มองว่าไม่ใช่สลิปจะจำผลไว้ และอ่านใหม่เฉพาะเมื่อเจ้าของกดปุ่ม

```mermaid
flowchart LR
  req[คำขอหน้าเว็บ] --> s{คุกกี้ถูกต้อง}
  s -->|ไม่| login[หน้า login]
  s -->|ใช่| parse[กรองค่าใน URL] --> q[lib/transactions] --> html[HTML จาก server]
  login --> try[tryLogin: จดก่อนแล้วนับ] -->|ผ่าน| cookie[ตั้งคุกกี้ 30 วัน]
```

## ฐานข้อมูล

```mermaid
erDiagram
  transactions {
    uuid id PK
    text type
    bigint amount_satang
    timestamptz occurred_at
    text sender_name
    text sender_bank
    text receiver_name
    text receiver_bank
    text reference
    text category
    text note
    text message_url
    text dedupe_key UK
    timestamptz created_at
  }
  processed_attachments {
    text attachment_id PK
    text outcome
    timestamptz processed_at
  }
  bot_state {
    text key PK
    text value
  }
  budgets {
    text category PK
    bigint limit_satang
    text alerted_month
    integer alerted_level
  }
  recurring {
    uuid id PK
    text name UK
    text category
    bigint amount_satang
    integer day_of_month
    text handled_month
  }
  bank_mails {
    text mail_id PK
    text message_id
    text outcome
    uuid transaction_id
    text direction
    bigint amount_satang
    timestamptz occurred_at
    boolean time_guessed
    text own_kind
    text bank
    text own_account
    text counter_account
    text counter_name
    text counter_bank
    timestamptz processed_at
  }
  login_failures {
    uuid id PK
    text ip_hash
    timestamptz failed_at
  }
```

ไม่มี foreign key โดยตั้งใจ `processed_attachments` ต้องอยู่ต่อแม้ลบรายการแล้ว เพื่อไม่ให้รูปเดิมถูกอ่านซ้ำ

`budgets` มีงบปัจจุบันของแต่ละหมวดเท่านั้น ไม่เก็บงบย้อนหลัง ถ้ายังไม่ได้สร้างตารางนี้ เว็บและสรุปจะทำงานเหมือนไม่ได้ตั้งงบ ส่วน `/budget` จะบอกให้รัน `npm run db:migrate`

`recurring` และ `bank_mails` ถ้ายังไม่ได้สร้างตาราง บอทไม่เตือนและไม่ส่งรายงานเทียบ ยอดไม่แยกรายการของบัญชีออม ส่วนการสำรองข้ามตารางนั้นไป ส่วนอื่นทำงานตามปกติ ยกเว้นเมื่อใส่ `MAIL_WEBHOOK_ID` ไว้ บอทจะไม่เปิดจนกว่าจะรัน `npm run db:migrate` เพราะอีเมลฉบับแรกที่จำผลไม่ได้จะทำให้สลิปหลังจากนั้นค้างตาม

`bank_mails` ไม่เก็บเนื้อหาอีเมล และฐานข้อมูลไม่รับเลขบัญชียาวกว่าสี่ตัว

## สัญญาที่ห้ามเปลี่ยนโดยไม่วางแผน

| สัญญา | รายละเอียด | ถ้าเปลี่ยน |
|---|---|---|
| ปุ่มใน Discord | `edit:` `delete:` `delete-yes:` `delete-no:` `type-<ประเภท>:` `deposit:` `withdraw:` ตามด้วย id, `retry:<ข้อความ>[:<รูป>]`, `save:<id>`, `recurring:<id>:<เดือน>`, `mail:<mail_id>[:<หมวด>]` และสองแบบนี้ที่เจ้าของยืนยันแล้วว่าเป็นคนละรายการ `recurring-apart:` `mail-apart:` (ต่อท้ายเหมือนกัน), `apart:<ข้อความ>:<รูป>` | ปุ่มในข้อความเก่ากดไม่ได้ |
| id ของรายการ | คำนวณจาก id ของรูป (`transactionId`) | กู้คำตอบหลังบอทดับไม่ได้ |
| `dedupe_key` | `ref:<รหัส>:<สตางค์>:<เวลา>` หรือ `data:...` ส่วนที่พิมพ์เองเป็น `manual:<id ของคำสั่ง>` ที่กดจากข้อความเตือนเป็น `manual:recurring:<id>:<เดือน>` และที่กดจากอีเมลเป็น `mail:<mail_id>` | สลิปเก่าอาจถูกบันทึกซ้ำ |
| ไฟล์จาก `scripts/gmail/Code.gs` | ชื่อ `mail-<id>.txt` หัว `id:` `from:` `received:` `subject:` แล้วบรรทัดว่าง ข้อความอื่นขึ้นต้นด้วย `heartbeat`, `skipped-otp` หรือ `unverified` | สคริปต์ที่เจ้าของวางไว้ใน Google ไม่ได้อัปเดตตาม repository บอทจะอ่านไม่ออก |
| `bot_state` | คีย์ `last_message_id`, `active_instance`, `last_summary`, `last_backup_week`, `last_backup_warning`, `last_mail_report`, `last_mail_seen`, `last_mail_warning`, `category:<ชื่อผู้รับ>` (หมวดที่จำ) และ `qr:<เลขอ้างอิง>` (id ของรายการ) | บอทเริ่มนับใหม่ ข้ามรูปที่ค้าง และส่งสรุปของเมื่อวานกับไฟล์สำรองอีกครั้ง |
| หมวดของเงินตัวเอง | `เงินออม` `ถอนเงินออม` `ยอดยกมา` `เงินออมยกมา` ใช้คู่กับประเภท `transfer` | คงเหลือและเงินออมย้อนหลังผิด |
| คุกกี้ `slip_session` | `<หมดอายุ>.<ลายเซ็น>` | ทุกเครื่องต้องล็อกอินใหม่ |
| URL ของเว็บ | `/?period=` และ `/transactions?period=&type=&category=&q=` โดย `period` เป็น `2026`, `2026-12` หรือ `2026-12-30` ส่วน `month=` แบบเดิมยังรับอยู่ | ลิงก์ที่บันทึกไว้ใช้ไม่ได้ |
| ไฟล์สำรอง `.json` | `version` เป็น 1 และมีทุกช่องของหกตาราง ไฟล์จากรุ่นก่อนไม่มี `recurring` หรือ `bank_mails` และยังกู้ได้ ถ้าเพิ่มช่องในตาราง ต้องยังอ่านไฟล์เก่าได้ | กู้จากไฟล์ที่สำรองไว้ก่อนหน้าไม่ได้ |
| ตัวแปรแวดล้อม | ตาม `env.example` | บอทหรือเว็บเริ่มไม่ได้ |

### เงื่อนไขที่ต้องจริงเสมอ

1. เฉพาะ `DISCORD_OWNER_ID` ในห้องที่ตั้งไว้เท่านั้นที่บันทึก แก้ไข หรือลบได้
2. ไม่ล็อกอินต้องไม่เห็นข้อมูลการเงิน
3. รูปเดียวกันบันทึกได้ไม่เกินหนึ่งรายการ
4. เงินเก็บเป็นสตางค์จำนวนเต็มและมากกว่าศูนย์
5. ตำแหน่งในห้องไม่ข้ามข้อความที่ยังทำไม่เสร็จ
6. `pending` และ `transfer` ไม่นับในรายรับและรายจ่าย
7. คงเหลือบวกเงินออมเท่ากับเงินเข้าลบเงินออกเสมอ การดึงเงินออมมาชดเชยไม่เขียนลงฐานข้อมูล
8. ผลลัพธ์ไม่ขึ้นกับ timezone ของเครื่อง ใช้เวลาไทยเสมอ

## การตัดสินใจสำคัญ

- **ดูบัญชีออมจาก `bank_mails` ตอนคิดยอด ไม่เก็บซ้ำในรายการ:** ไม่ต้องเปลี่ยนตาราง และแก้ประเภทของรายการทีหลังแล้วยอดตามไปเอง ข้อแลกคือรายการที่ไม่มีอีเมลคู่กันคิดที่คงเหลือเสมอ
- **บันทึกจากอีเมลเมื่อเจ้าของกดเท่านั้น:** AI อ่านยอดหรือทิศทางผิดได้ และคนที่ได้ลิงก์ webhook ไปส่งอีเมลปลอมได้ การกดทำให้เจ้าของเห็นยอดก่อนทุกครั้ง
- **อีเมลที่อ่านไม่ได้ชั่วคราวไม่หยุดห้อง:** ถ้าโควตา Gemini หมด จำเป็น `waiting` แล้วเลื่อนตำแหน่งไปต่อ สลิปหลังจากนั้นจึงไม่ต้องรอ ของที่ค้างอ่านในรอบแยกของ `bot/app.ts` โดยตอบก่อนแล้วจึงจำผล ถ้าบอทดับพอดีจะตอบซ้ำหนึ่งครั้ง ดีกว่าเจ้าของไม่ได้คำตอบ ฉบับใหม่ที่มาภายในหนึ่งนาทีหลัง AI ตอบไม่ได้เข้าคิวรอโดยไม่ถาม AI ซ้ำ ต่างจากการจำผลลงฐานข้อมูลไม่ได้ ซึ่งไม่เลื่อนตำแหน่ง
- **กู้ข้อมูลลงฐานข้อมูลว่างเท่านั้น:** รวมกับข้อมูลที่มีอยู่ต้องตัดสินว่าฝั่งไหนถูก ซึ่งเดาแทนเจ้าของไม่ได้ ระหว่างกู้ล็อกทั้งหกตารางไว้ บอทที่เพิ่งเปิดจึงเขียนแทรกไม่ได้
- **วาดกราฟใน Discord ด้วย `next/og`:** มากับ Next.js ที่ติดตั้งอยู่แล้ว และมีฟอนต์ในตัว ผลจึงเหมือนกันทุกเครื่อง ฟอนต์นั้นไม่มีภาษาไทย ในรูปจึงมีแต่ตัวเลข ส่วนคำอธิบายอยู่ในข้อความ ใช้แรมเพิ่มราว 100 MB หลังวาดครั้งแรก
- **ใช้ `Dockerfile` แทน `railway.json`:** Railway เลิกอ่าน `railway.json` วันที่ 1 ม.ค. 2570 และ `Dockerfile` ย้ายไปผู้ให้บริการอื่นได้ เรียก `node` ตรงๆ เพื่อให้บอทได้รับสัญญาณปิด ส่วน Vercel เลือก Next.js ก่อน `Dockerfile` จึงห้ามเปลี่ยนชื่อเป็น `Dockerfile.vercel`
- **แยกบอทจากเว็บ:** การอ่านรูปในห้องอัตโนมัติต้องต่อ Discord ค้างไว้ ซึ่งฟังก์ชันของ Vercel ทำไม่ได้
- **เว็บใช้สิทธิ์ฐานข้อมูลเดียวกับบอท:** แยก role ต้องตั้งค่าใน Neon และ Vercel เพิ่ม ยังไม่คุ้มสำหรับผู้ใช้คนเดียว
- **บอทดูนาฬิกาทุกนาทีและจำช่วงที่ส่งสรุปแล้ว:** คอมอาจปิดหรือหลับข้ามเที่ยงคืน การตั้งปลุกครั้งเดียวจะพลาด ถ้าส่งแล้วแต่จำไม่สำเร็จ อาจส่งช่วงนั้นซ้ำหนึ่งครั้ง ซึ่งดีกว่าไม่ได้ส่ง
- **ไม่เก็บรูปในฐานข้อมูล:** เก็บแค่ลิงก์ไปยังข้อความใน Discord
- **ข้อความใหม่และข้อความค้างใช้ทางเดียวกัน:** ป้องกันข้อความใหม่ทำให้ตำแหน่งข้ามข้อความค้าง
- **สลิปซ้ำยอมให้ตัวอักษรในรหัสต่างได้ 3 ตัว แต่ตัวเลขต้องตรง:** AI อ่านตัวอักษรคล้ายกันเพี้ยนได้
- **สลิปที่ฝั่งเดียวไม่มีเลขอ้างอิงนับว่าซ้ำเมื่อยอด วัน และเวลาที่พิมพ์ตรงกัน:** ถ้าอ่านเวลาไม่ออกจะบันทึกแยก เพราะยืนยันไม่ได้ว่าเป็นใบเดียวกัน
- **QR เป็นชั้นเสริมของกฎสลิปซ้ำ ไม่แทนกฎเดิม:** QR ตรงกันคือใบเดียวกัน QR ต่างกันคือคนละใบ ถ้าฝั่งใดไม่มี QR ใช้กฎเดิมทุกข้อ เลขจาก QR เก็บใน `bot_state` แยกจากช่อง `reference` เพราะเลขที่พิมพ์กับเลขใน QR อาจไม่ใช่เลขเดียวกัน ถ้าปนกันจะเทียบกับใบที่ไม่มี QR ไม่ได้
- **จำหมวดเฉพาะเมื่อเจ้าของเปลี่ยนเอง:** ถ้าจำหมวดที่ AI เดาด้วย การแก้ยอดหรือวันที่จะทำให้หมวดที่ผิดติดไปทุกใบ
- **รายการประจำเตือนอย่างเดียว ไม่บันทึกเอง:** บอทไม่รู้ว่าจ่ายจริงหรือยัง ถ้าบันทึกเองแล้วส่งสลิปตามมาจะนับซ้ำ หนึ่งรายการที่บันทึกแล้วนับให้รายการประจำที่ยอดใกล้สุดอันเดียว ค่าบริการสองอันที่ราคาใกล้กันจึงไม่บังกัน
- **รวมยอดเป็นรายวันครั้งเดียว แล้วรวมต่อเป็นเดือนและปีในโค้ด:** การ์ด กราฟ ตาราง และหมวดหมู่จึงมาจากข้อมูลชุดเดียวกันและตรงกันเสมอ
- **ออมกับถอนเป็นหมวดของ `transfer` ไม่ใช่ประเภทใหม่:** ฐานข้อมูลรับแค่สี่ประเภท จึงไม่ต้องแก้โครงสร้างตาราง
- **ดึงเงินออมตอนจบวัน ไล่ตั้งแต่รายการแรก:** การถอนกับการจ่ายในวันเดียวกันอาจบันทึกสลับลำดับ และเงินออมที่ใช้แล้วต้องไม่กลับมาเอง ข้อแลกคือทุกหน้าต้องรวมยอดจากทุกรายการ
- **วาดกราฟด้วย SVG เอง ไม่ใช้ไลบรารี:** มีกราฟแค่สามแบบ และตารางข้างกราฟมีตัวเลขเดียวกันสำหรับโปรแกรมอ่านจอ
- **สีผูกกับหมวดหมู่ ไม่ใช่อันดับ:** เปลี่ยนเดือนแล้วสีเดิมยังหมายถึงหมวดเดิม ชุดสีผ่านการตรวจความต่างสำหรับตาบอดสีบนพื้นมืด
