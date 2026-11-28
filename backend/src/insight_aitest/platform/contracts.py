# -*- coding: utf-8 -*-
"""平台扩展点契约（依赖倒置）。

平台内核（platform/）只依赖本模块定义的抽象注册表，不再直接 import
任何业务模块（modules/*）。各业务模块在加载时通过 manifest.yaml 的
backend.hooks 回调向此处注册自己的能力（生命周期、MCP 挂载、仪表盘统计、
项目引用计数等）。
"""

from __future__ import annotations

from contextlib import AbstractAsyncContextManager
from typing import Any, Callable, Optional

from fastapi import FastAPI


class PlatformContracts:
    """平台级扩展点注册表。"""

    def __init__(self) -> None:
        self.startup_hooks: list[Callable[[], None]] = []
        self.lifespan_hooks: list[Callable[[FastAPI], AbstractAsyncContextManager[Any]]] = []
        self.app_mount_hooks: list[Callable[[FastAPI], None]] = []
        self.dashboard_run_providers: dict[str, Callable[[int], list[dict[str, Any]]]] = {}
        self.dashboard_testcase_provider: Optional[Callable[[], list[Any]]] = None
        self.project_env_counter: Optional[Callable[[int], int]] = None
        self.project_ref_counters: dict[str, Callable[[int], int]] = {}
        self.react_config_factory: Optional[Callable[[dict[str, Any]], Any]] = None
        self.ai_db_initializer: Optional[Callable[[str], None]] = None

    def register_startup_hook(self, fn: Callable[[], None]) -> None:
        if fn not in self.startup_hooks:
            self.startup_hooks.append(fn)

    def register_lifespan_hook(
        self, fn: Callable[[FastAPI], AbstractAsyncContextManager[Any]]
    ) -> None:
        if fn not in self.lifespan_hooks:
            self.lifespan_hooks.append(fn)

    def register_app_mount_hook(self, fn: Callable[[FastAPI], None]) -> None:
        if fn not in self.app_mount_hooks:
            self.app_mount_hooks.append(fn)

    def register_dashboard_runs(
        self, module_id: str, fn: Callable[[int], list[dict[str, Any]]]
    ) -> None:
        self.dashboard_run_providers[module_id] = fn

    def register_dashboard_testcases(self, fn: Callable[[], list[Any]]) -> None:
        self.dashboard_testcase_provider = fn

    def register_project_env_counter(self, fn: Callable[[int], int]) -> None:
        self.project_env_counter = fn

    def register_project_ref_counter(self, key: str, fn: Callable[[int], int]) -> None:
        self.project_ref_counters[key] = fn

    def register_react_config_factory(self, fn: Callable[[dict[str, Any]], Any]) -> None:
        self.react_config_factory = fn

    def register_ai_db_initializer(self, fn: Callable[[str], None]) -> None:
        self.ai_db_initializer = fn


contracts = PlatformContracts()
