# -*- coding: utf-8 -*-
"""
平台内核 - 装配 FastAPI 应用的唯一入口。

装配流水线：config → logging → db → scan modules → assemble app。
"""

from __future__ import annotations

import os
import sys
from contextlib import AsyncExitStack, asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from logzero import logger

from insight_aitest import __version__

# 兼容旧 main.py 的 sys.path 注入（worktree 开发模式）
_PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if _PROJECT_ROOT not in sys.path:
    sys.path.insert(0, _PROJECT_ROOT)

# 让 manifest 里的短路径 import（如 performance.routes）可用
_MODULES_PARENT = str(Path(__file__).parent.parent / "modules")
if _MODULES_PARENT not in sys.path:
    sys.path.insert(0, _MODULES_PARENT)

_MODULES_DIR = Path(__file__).parent.parent / "modules"


def _allowed_origins() -> list[str]:
    return os.getenv(
        "ALLOWED_ORIGINS",
        "http://localhost:80,http://localhost:81,http://localhost:3000,http://localhost:8000,"
        "http://127.0.0.1:80,http://127.0.0.1:81",
    ).split(",")


def build_app() -> FastAPI:
    """装配并返回 FastAPI 应用。"""
    from insight_aitest.platform.logging_config import setup_logging

    # 配置日志持久化
    setup_logging()

    from insight_aitest.platform.api.platform import (
        build_platform_router,
        set_registry_view,
        set_dashboard_provider,
    )
    from insight_aitest.platform.api.dashboard import build_dashboard_provider
    from insight_aitest.platform.contracts import contracts
    from insight_aitest.platform.module_registry import ModuleLoadError, ModuleRegistry

    # 1. 扫描模块清单（校验 + 拓扑排序）
    registry = ModuleRegistry()
    registry.scan(str(_MODULES_DIR))
    logger.info(
        f"已扫描到 {len(registry.modules)} 个模块: " f"{[m.manifest.id for m in registry.modules]}"
    )

    # 2. 解析后端 router/websocket/hooks（import 时校验并注册平台扩展点）
    try:
        registry.resolve_backends()
    except ModuleLoadError as e:
        logger.error(f"模块后端加载失败，启动中止: {e}")
        raise

    # 2.1 旧 ai_kb.db → kb.db + ai.db 迁移（幂等，已迁移则跳过）
    try:
        from insight_aitest.platform.services.kb.database import migrate_from_legacy

        base = os.path.expanduser("~/.insight_eye")
        migrated = migrate_from_legacy(
            ai_kb_path=os.path.join(base, "ai_kb.db"),
            kb_db_path=os.path.join(base, "kb.db"),
            ai_db_path=os.path.join(base, "ai.db"),
        )
        if migrated:
            logger.info("已迁移旧 ai_kb.db → kb.db + ai.db（备份为 ai_kb.db.migrated）")
    except Exception as e:
        logger.warning(f"KB 迁移检查失败（非致命，继续启动）: {e}")

    # 3. 注入清单视图给平台 API
    set_registry_view(registry.to_public_list)
    set_dashboard_provider(build_dashboard_provider())

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        logger.info("Insight-AITest 平台启动")
        for hook in contracts.startup_hooks:
            try:
                hook()
            except Exception as e:
                logger.warning(f"模块启动钩子执行提示: {e}")
        async with AsyncExitStack() as stack:
            for ctx_factory in contracts.lifespan_hooks:
                await stack.enter_async_context(ctx_factory(app))
            yield
        logger.info("Insight-AITest 平台关闭")

    app = FastAPI(
        title="Insight-AITest Platform API",
        version=__version__,
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=_allowed_origins(),
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    from insight_aitest.platform.auth.middleware import AuditLogMiddleware

    app.add_middleware(AuditLogMiddleware)

    # 4. 平台级路由
    app.include_router(build_platform_router(), prefix="/api/platform")

    # 4.1 项目分类路由
    from insight_aitest.platform.api.projects import build_projects_router

    app.include_router(build_projects_router(), prefix="/api/platform")

    # 4.2 用户与认证路由
    from insight_aitest.platform.auth.routes import router as auth_router

    app.include_router(auth_router, prefix="/api/platform")

    # 5. 模块路由（按拓扑序注册）
    for lm in registry.modules:
        if lm.router is not None:
            app.include_router(lm.router, prefix=f"/api/modules/{lm.manifest.id}")
            logger.info(f"已注册模块路由: /api/modules/{lm.manifest.id}")
            # 兼容简写别名: /api/{lm.manifest.id}
            app.include_router(lm.router, prefix=f"/api/{lm.manifest.id}")
        if lm.websocket is not None:
            ws_path = f"/api/modules/{lm.manifest.id}/ws/monitoring/{{session_id}}"
            app.websocket(ws_path)(lm.websocket)
            logger.info(f"已注册模块 WebSocket: {ws_path}")

    # 5.1 模块自定义应用挂载钩子（如 MCP 服务 /mcp）
    for mount_hook in contracts.app_mount_hooks:
        mount_hook(app)

    if not _mount_frontend(app):

        @app.get("/")
        async def root():
            return {"name": "Insight-AITest Platform API", "version": __version__, "docs": "/docs"}

    return app


def _mount_frontend(app: FastAPI) -> bool:
    """当设置了 FRONTEND_DIST_DIR 且存在构建产物时，由 FastAPI 托管前端静态资源与 SPA 路由。"""
    dist_env = os.getenv("FRONTEND_DIST_DIR", "").strip()
    if not dist_env:
        return False

    dist_root = Path(dist_env).resolve()
    index_file = dist_root / "index.html"
    if not index_file.is_file():
        logger.warning(f"FRONTEND_DIST_DIR={dist_root} 未找到 index.html，跳过前端静态托管")
        return False

    assets_dir = dist_root / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="frontend-assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def spa_fallback(full_path: str):
        if full_path.startswith("api/") or full_path == "api":
            raise HTTPException(status_code=404, detail="Not Found")
        if full_path:
            candidate = (dist_root / full_path).resolve()
            if candidate.is_relative_to(dist_root) and candidate.is_file():
                return FileResponse(candidate)
        return FileResponse(index_file)

    logger.info(f"已挂载前端静态资源: {dist_root}")
    return True
