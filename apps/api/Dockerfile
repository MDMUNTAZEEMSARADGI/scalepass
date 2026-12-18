FROM node:24-alpine
WORKDIR /app

# Keep the workspace layout so npm and the shared TypeScript imports resolve.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci --workspace @scalepass/api --omit=dev

COPY apps/api/src/ apps/api/src/
COPY apps/api/db/ apps/api/db/
COPY packages/ packages/

ENV NODE_ENV=production
USER node
EXPOSE 4000
CMD ["node", "apps/api/src/server.ts", "production"]
