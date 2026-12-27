# 后端镜像。小程序由微信客户端运行，用 compose 的 miniapp-build 编译，不放进这个镜像。
FROM python:3.12-slim AS base
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /app
# 依赖单独一层：只改代码时不会重新安装。
COPY requirements-miniapp.txt .
RUN pip install -r requirements-miniapp.txt
RUN useradd --create-home --uid 10001 roam && mkdir .data && chown roam:roam .data
COPY backend backend
COPY src src

FROM base AS test
RUN pip install 'pytest>=9,<10' 'pytest-asyncio>=1,<2'
COPY pyproject.toml .
COPY tests tests
USER roam
CMD ["python", "-m", "pytest", "-q", "-rs", "-p", "no:cacheprovider", "tests"]

FROM base AS runtime
USER roam
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=4s --start-period=20s --retries=6 \
  CMD ["python", "-c", "import urllib.request as r; r.urlopen('http://127.0.0.1:8000/api/v1/health', timeout=3)"]
CMD ["python", "-m", "backend.app"]
