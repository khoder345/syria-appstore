# متجر — Matjar (Docker)
FROM node:22-slim

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

# أدوات بناء better-sqlite3
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm install --omit=dev

COPY . .

RUN mkdir -p data/uploads/apk data/uploads/icons data/uploads/screenshots

EXPOSE 3000

CMD ["node", "server.js"]
