# -*- coding: utf-8 -*-
"""API 自动化模块向平台内核注册的扩展点回调。"""

from __future__ import annotations

from insight_aitest.platform.contracts import contracts


def register() -> None:
    from insight_aitest.modules.api.deps import get_run_db

    contracts.register_dashboard_runs("api", lambda limit: get_run_db().list_runs(limit=limit))
    contracts.register_project_ref_counter(
        "api_runs", lambda pid: get_run_db().count_by_project(pid)
    )
