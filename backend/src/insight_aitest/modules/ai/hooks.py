# -*- coding: utf-8 -*-
"""AI 模块向平台内核注册的扩展点回调。"""

from __future__ import annotations

from insight_aitest.platform.contracts import contracts


def register() -> None:
    from insight_aitest.modules.ai.agent.reactor import ReActConfig
    from insight_aitest.modules.ai.deps import get_db
    from insight_aitest.modules.ai.persistence.database import AIDatabase

    contracts.register_react_config_factory(ReActConfig.from_dict)
    contracts.register_ai_db_initializer(lambda path: AIDatabase(path))
    contracts.register_project_ref_counter(
        "conversations", lambda pid: get_db().count_conversations_by_project(pid)
    )
    contracts.register_project_ref_counter(
        "tasks", lambda pid: get_db().count_tasks_by_project(pid)
    )
