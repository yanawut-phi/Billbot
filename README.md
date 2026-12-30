# สมุดรายรับรายจ่ายจากสลิป

ส่งรูปสลิปใน Discord แล้วบอทอ่านและบันทึกลงฐานข้อมูล ดูสรุปได้บนเว็บ บอทไม่ได้ตรวจว่าสลิปเป็นของแท้

ลองดูเว็บด้วยข้อมูลตัวอย่างได้ทันที ไม่ต้องมีคีย์: `npm run demo` แล้วเปิด http://localhost:3100 (รหัสผ่าน `demo-password`)

## ติดตั้งครั้งแรก

ก่อนเริ่ม คัดลอก `env.example` เป็น `.env` แล้วใส่ค่าตามขั้นตอนด้านล่าง ค่าในไฟล์นี้เป็นความลับ ห้ามส่งให้ใคร

### 1. ฐานข้อมูล (Neon)
1. สมัครที่ https://neon.com แล้วสร้างโปรเจกต์ เลือก region **Singapore**
2. กด **Connect** เปิด **Connection pooling** แล้วคัดลอก connection string ใส่ `DATABASE_URL`
3. รัน `npm run db:migrate`

### 2. AI อ่านสลิป (Gemini แบบฟรี)
1. เข้า https://aistudio.google.com/apikey ด้วยบัญชี Google
2. สร้าง API key ใส่ `GEMINI_API_KEY` ไม่ต้องผูกบัตร และอย่าเปิด billing ในโปรเจกต์นี้ถ้าไม่ต้องการให้คิดเงิน
3. ใส่ชื่อคุณตามที่ขึ้นบนสลิปใน `OWNER_NAMES` ทั้งไทยและอังกฤษ บอทใช้ชื่อนี้แยกรายรับกับรายจ่าย
4. ลองอ่านสลิปจริงโดยไม่บันทึก: วางรูปในโฟลเดอร์ `samples` แล้วรัน `npm run slip:test -- samples/ชื่อไฟล์.jpg`

### 3. บอท Discord
1. ไปที่ https://discord.com/developers/applications กด **New Application**
2. หน้า **Bot**: กด **Reset Token** ใส่ `DISCORD_TOKEN` แล้วเปิด **Message Content Intent**
3. หน้า **OAuth2 > URL Generator**: เลือก scope `bot` และ `applications.commands` เลือกสิทธิ์ View Channels, Send Messages, Embed Links, Attach Files, Read Message History แล้วเปิดลิงก์ที่ได้เพื่อเชิญบอทเข้าเซิร์ฟเวอร์
4. ในแอป Discord เปิด **Settings > Advanced > Developer Mode** แล้วคลิกขวา > Copy ID
   - ที่ชื่อคุณ: `DISCORD_OWNER_ID`
   - ที่เซิร์ฟเวอร์: `DISCORD_GUILD_ID`
   - ที่ห้องส่งสลิป: `DISCORD_CHANNEL_ID` (แนะนำให้ใช้ห้องส่วนตัว เพราะคนในห้องเห็นสลิป)
5. รัน `npm run bot`

### 4. เว็บ (Vercel)
1. รัน `npx vercel` แล้วทำตามขั้นตอนบนจอ
2. ใน Vercel ไปที่ **Settings > Environment Variables** ใส่ 3 ค่า
   - `DATABASE_URL` ค่าเดียวกับใน `.env`
   - `WEB_PASSWORD` อย่างน้อย 12 ตัวอักษร
   - `SESSION_SECRET` สุ่มด้วย `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
3. รัน `npx vercel --prod`

ไม่ต้องใส่คีย์ของ Discord และ Gemini ใน Vercel

## การใช้งาน

- ส่งรูปในห้องที่ตั้งไว้ หรือใช้ `/slip` บอทบันทึกทันทีแล้วตอบสรุปพร้อมปุ่ม **แก้ไข** และ **ลบ**
- ข้อความที่พิมพ์มากับรูปจะเป็นโน้ต
- บอททำงานเมื่อคอมเปิดและ `npm run bot` รันอยู่ เปิดกลับมาแล้วจะตามอ่านรูปที่ค้างในห้องให้ ยกเว้นครั้งแรกสุด ซึ่งเริ่มนับจากตอนเปิด
- เปิดบอทได้ทีละตัว ถ้าเปิดซ้อน ตัวเก่าจะหยุดเองเมื่อมีข้อความใหม่ในห้อง
- กด `Ctrl+C` เพื่อปิด บอทจะรอสลิปที่กำลังอ่านให้เสร็จก่อน
- วันที่บนสลิปที่เป็นอนาคตถือว่าอ่านผิด บอทจะใช้เวลาที่ส่งรูปแทนและแจ้งให้ตรวจ
- รายการที่ยังไม่รู้ประเภทจะยังไม่รวมในยอด จนกว่าจะกดเลือกใน Discord
- ถ้าลบข้อความใน Discord ลิงก์ "ดูสลิป" บนเว็บจะเปิดไม่ได้ แต่รายการยังอยู่

ถ้าอ่านไม่แม่น เปลี่ยน `SLIP_MODEL` เป็น `gemini-3.8-flash` ซึ่งเก่งกว่าแต่โควตาฟรีต่อวันน้อยกว่ามาก ดูโควตาจริงของคุณได้ใน AI Studio

**ความเป็นส่วนตัว:** ในแพ็กเกจฟรี Google ใช้ข้อมูลที่ส่งไปพัฒนาผลิตภัณฑ์ได้ รูปสลิปมีชื่อและข้อมูลการเงินของคุณและคู่โอน ถ้าไม่ต้องการ ให้เปิดแบบเสียเงินใน AI Studio

## สำหรับแก้โค้ด

`bot/` บอท, `app/` เว็บ, `lib/` ส่วนที่ใช้ร่วมกัน, `drizzle/` ไฟล์สร้างตาราง

`npm test`, `npm run typecheck`, `npm run build` และเมื่อแก้ `lib/db/schema.ts` ให้รัน `npm run db:generate` ตามด้วย `npm run db:migrate`
