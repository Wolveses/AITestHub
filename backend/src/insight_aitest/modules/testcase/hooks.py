# -*- coding: utf-8 -*-
"""测试用例模块向平台内核注册的扩展点回调。"""

from __future__ import annotations

from insight_aitest.platform.contracts import contracts


def _warmup_db() -> None:
    from insight_aitest.modules.testcase.deps import get_tc_db

    get_tc_db()


def register() -> None:
    from insight_aitest.modules.testcase.deps import get_tc_db

    contracts.register_startup_hook(_warmup_db)
    contracts.register_dashboard_testcases(lambda: get_tc_db().list_cases())
    contracts.register_project_ref_counter(
        "testcases", lambda pid: get_tc_db().count_by_project(pid)
    )
