# 阶段 1：构建前端静态资源
FROM node:22-alpine AS frontend-builder
WORKDIR /app/frontend

COPY insight_aitest/shell-frontend/package.json insight_aitest/shell-frontend/package-lock.json* ./
RUN npm ci

COPY insight_aitest/shell-frontend/ ./
ENV NODE_OPTIONS="--max-old-space-size=4096"
RUN npm run build

# 阶段 2：后端 + 前端静态资源一体镜像（python:3.12-slim + 国内源仅安装 Chromium）
FROM python:3.12-slim
WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    INSIGHT_LOG_DIR=/app/logs \
    FRONTEND_DIST_DIR=/app/frontend_dist \
    PLAYWRIGHT_DOWNLOAD_HOST=https://npmmirror.com/mirrors/playwright

# 切换 Debian apt 为国内镜像源，加速 playwright install-deps
RUN if [ -f /etc/apt/sources.list.d/debian.sources ]; then \
        sed -i 's/deb.debian.org/mirrors.aliyun.com/g; s/security.debian.org/mirrors.aliyun.com/g' /etc/apt/sources.list.d/debian.sources; \
    elif [ -f /etc/apt/sources.list ]; then \
        sed -i 's/deb.debian.org/mirrors.aliyun.com/g; s/security.debian.org/mirrors.aliyun.com/g' /etc/apt/sources.list; \
    fi

COPY requirements.txt pyproject.toml ./
RUN pip install --upgrade pip -i https://pypi.tuna.tsinghua.edu.cn/simple && \
    pip install -i https://pypi.tuna.tsinghua.edu.cn/simple -r requirements.txt

# Playwright 自带的 node 依赖 libatomic1，必须先安装系统依赖再执行 playwright install
RUN apt-get update && \
    apt-get install -y --no-install-recommends libatomic1 ca-certificates && \
    playwright install-deps chromium && \
    playwright install chromium && \
    rm -rf /var/lib/apt/lists/*

COPY insight_aitest ./insight_aitest
COPY --from=frontend-builder /app/frontend/dist /app/frontend_dist

EXPOSE 8001

CMD ["uvicorn", "insight_aitest.platform.kernel:build_app", "--factory", "--host", "0.0.0.0", "--port", "8001"]
