FROM node:24-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /srv
COPY package*.json ./
COPY prisma prisma
RUN npm ci && npx prisma generate
COPY . .
RUN npm run build
USER node
CMD ["npm","run","api"]
FROM nginxinc/nginx-unprivileged:alpine AS web
COPY infra/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=runtime /srv/apps/web/dist /usr/share/nginx/html
