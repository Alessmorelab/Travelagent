# 第三方开源项目 Joooook/12306-mcp（MIT），版本和依赖由 package-lock.json 锁定。
FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
USER node
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=4s --start-period=15s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/mcp').then(() => process.exit(0), () => process.exit(1))"]
CMD ["node_modules/.bin/12306-mcp", "--host", "0.0.0.0", "--port", "8080", "--allowed-host", "railway", "127.0.0.1"]
