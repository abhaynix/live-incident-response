FROM node:22-alpine AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && apk add --no-cache openssl
ARG VITE_ENABLE_SIMULATOR=true
ENV VITE_ENABLE_SIMULATOR=$VITE_ENABLE_SIMULATOR
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build

FROM build AS api
ENV NODE_ENV=production
USER node
WORKDIR /app/apps/api
CMD ["sh", "-c", "./node_modules/.bin/prisma migrate deploy && node dist/index.js"]

FROM build AS simulator
ENV NODE_ENV=production
USER node
WORKDIR /app/apps/simulator
CMD ["node", "dist/index.js"]

FROM nginx:alpine AS web
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
