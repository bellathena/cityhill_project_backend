FROM node:20-alpine

RUN apk add --no-cache openssl

WORKDIR /app

# ก็อปปี้ไฟล์ที่จำเป็นก่อน
COPY package*.json ./
COPY prisma ./prisma 

RUN npm install
# Generate Prisma Client ทันทีหลัง install dependencies
RUN npx prisma generate

COPY . .

EXPOSE 3000

# เริ่ม API เมื่อ Prisma อัปเดตฐานข้อมูลสำเร็จแล้วเท่านั้น
CMD ["sh", "-c", "npx prisma migrate deploy && exec npm start"]
