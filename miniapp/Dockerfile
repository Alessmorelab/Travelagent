# 网页版镜像：编译 Taro 网页包，再由 Nginx 提供页面并转发接口。
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY babel.config.js tsconfig.json ./
COPY config config
COPY src src
RUN npm run build:web && test -s dist-web/index.html

FROM nginx:1.28-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist-web /usr/share/nginx/html
HEALTHCHECK --interval=10s --timeout=3s --retries=5 CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1
