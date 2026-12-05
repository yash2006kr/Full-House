FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json ./
COPY server/package*.json ./server/
COPY client/package*.json ./client/
RUN npm --prefix server install && npm --prefix client install
COPY . .
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=4000
COPY --from=builder /app/server/package*.json ./server/
COPY --from=builder /app/server/node_modules ./server/node_modules
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/client/dist ./client/dist
VOLUME ["/app/server/data"]
EXPOSE 4000
CMD ["node", "server/dist/index.js"]
