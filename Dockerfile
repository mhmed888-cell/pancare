# PANCARE institutional platform — production image
FROM node:24-alpine

ENV NODE_ENV=production
WORKDIR /app

# Refresh OS packages in this stage (Alpine base) before dropping privileges
RUN echo "os-refresh 2026-12-05" && apk upgrade --no-cache

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY . .

# Writable locations for the JSON content store and uploaded media
RUN mkdir -p data uploads public/docs \
  && chown -R node:node /app

ENV PORT=3000
EXPOSE 3000

USER node
CMD ["node", "server/index.js"]
