# -*- coding: utf-8 -*-
"""Mobile 自动化模块向平台内核注册的扩展点回调。"""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from logzero import logger

from insight_aitest.platform.contracts import contracts


@asynccontextmanager
async def _mobile_mcp_lifespan(_app: FastAPI):
    from insight_aitest.modules.mobile.automation.mcp_server import get_mcp_server

    async with get_mcp_server().session_manager.run():
        logger.info("Mobile MCP 服务已启动: /api/modules/mobile/mcp")
        yield


def _mount_mobile_mcp(app: FastAPI) -> None:
    from insight_aitest.modules.mobile.automation.mcp_server import mount_mobile_mcp

    mount_mobile_mcp(app)
    logger.info("已挂载 Mobile MCP 服务: /api/modules/mobile/mcp")


def register() -> None:
    contracts.register_lifespan_hook(_mobile_mcp_lifespan)
    contracts.register_app_mount_hook(_mount_mobile_mcp)
