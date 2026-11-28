# -*- coding: utf-8 -*-
"""UI 自动化模块向平台内核注册的扩展点回调。"""

from __future__ import annotations

import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI
from logzero import logger

from insight_aitest.platform.contracts import contracts


def _start_workspace_maintenance() -> None:
    from insight_aitest.modules.ui.automation.engine.maintenance import (
        run_workspace_maintenance,
    )

    threading.Thread(
        target=run_workspace_maintenance, daemon=True, name="ui-workspace-maintenance"
    ).start()


@asynccontextmanager
async def _mcp_lifespan(_app: FastAPI):
    from insight_aitest.modules.ui.automation.mcp.mcp_server import get_mcp_server

    async with get_mcp_server().session_manager.run():
        logger.info("MCP 服务已启动: /mcp")
        yield


def _mount_mcp(app: FastAPI) -> None:
    from insight_aitest.modules.ui.automation.mcp.mcp_server import mount_mcp

    mount_mcp(app)
    logger.info("已挂载 MCP 服务: /mcp")


def register() -> None:
    from insight_aitest.modules.ui.automation.persistence.deps import get_automation_db
    from insight_aitest.modules.ui.deps import get_run_db

    contracts.register_startup_hook(_start_workspace_maintenance)
    contracts.register_lifespan_hook(_mcp_lifespan)
    contracts.register_app_mount_hook(_mount_mcp)
    contracts.register_dashboard_runs("ui", lambda limit: get_run_db().list_runs(limit=limit))
    contracts.register_project_ref_counter(
        "ui_runs", lambda pid: get_run_db().count_by_project(pid)
    )
    contracts.register_project_env_counter(lambda pid: len(get_automation_db().list_envs(pid)))
