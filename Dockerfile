FROM node:22-alpine AS builder
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY web/package*.json ./web/
RUN npm --prefix web ci

COPY tsconfig.json ./
COPY src ./src
COPY web ./web
COPY data ./data

RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV DB_PATH=/tmp/twiggy.db

COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/web/dist ./web/dist
COPY --from=builder /app/data ./data

# Hugging Face Spaces runs containers as non-root UID 1000
RUN chown -R 1000:1000 /app
USER 1000

EXPOSE 3000
CMD ["node", "--no-warnings", "dist/server.js"]
