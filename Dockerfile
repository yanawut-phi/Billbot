# สำหรับรันบอทบนเซิร์ฟเวอร์ เช่น Railway เท่านั้น เว็บอยู่บน Vercel และไม่ใช้ไฟล์นี้
FROM node:26-slim
ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# เลือกเฉพาะที่บอทใช้ ไฟล์ .env และรูปสลิปจึงไม่มีทางติดเข้ามา
COPY tsconfig.json ./
COPY lib ./lib
COPY bot ./bot

USER node
# เรียก node ตรงๆ ไม่ผ่าน npm บอทจะได้รับสัญญาณปิดและทำงานที่ค้างให้เสร็จก่อน
CMD ["node", "--import", "tsx", "bot/index.ts"]
