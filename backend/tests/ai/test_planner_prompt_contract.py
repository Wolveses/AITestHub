# -*- coding: utf-8 -*-
"""Planner 契约回归测试。

验证取消策略选择步骤后，默认仅保留「全量测试用例设计」策略，
且两阶段（extract_test_points 单步 → 前端确认后 write_cases_batch）契约不被破坏。
"""
from __future__ import annotations

from insight_aitest.modules.ai.agent.planner import (
    Planner,
    _UNDERSTAND_PROMPT,
)
from insight_aitest.platform.services.llm.config import LLMConfig


class _DummyLLM:
    def chat(self, messages, **kwargs):
        return "{}"


def test_default_strategy_is_full_test_case_design():
    """默认且唯一策略必须是「全量测试用例设计」，且 plan 仅含 extract_test_points。"""
    planner = Planner(_DummyLLM(), LLMConfig(llm_api_key="fake"))
    strategies = planner.propose_strategies({"summary": "登录功能", "scope": ["登录"]})
    assert len(strategies) == 1
    strat = strategies[0]
    assert strat["id"] == "full"
    assert strat["label"] == "全量测试用例设计"
    assert [s["skill"] for s in strat["plan"]] == ["extract_test_points"]


def test_default_strategy_enforces_two_stage_without_write_cases_batch():
    """阶段1 plan 不能包含 write_cases_batch（必须经人工确认测试点后由 generate-batch 触发）。"""
    planner = Planner(_DummyLLM(), LLMConfig(llm_api_key="fake"))
    strategies = planner.propose_strategies({"summary": "登录功能", "scope": ["登录"]})
    skills = [s["skill"] for s in strategies[0]["plan"]]
    assert "write_cases_batch" not in skills


def test_understand_prompt_renders_valid_json_example():
    """_UNDERSTAND_PROMPT 渲染后的 JSON 示例必须是合法纯 JSON（不含 // 注释或伪语法）。"""
    import json

    rendered = _UNDERSTAND_PROMPT.format(intent="测试登录", documents="无")
    start = rendered.find('{\n  "intent_type"')
    assert start != -1
    candidate = rendered[start : rendered.rfind("}") + 1]
    parsed = json.loads(candidate)
    assert "intent_type" in parsed
    assert isinstance(parsed["is_actionable"], bool)
