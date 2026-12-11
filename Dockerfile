FROM node:22-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY migrations ./migrations
COPY public ./public
COPY src ./src

EXPOSE 3000

CMD ["node", "src/server.js"]
