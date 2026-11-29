# -*- coding: utf-8 -*-
"""分析器测试（mock LLM + retriever）。"""
from unittest.mock import MagicMock

from insight_aitest.modules.testcase.generator.analyzer import (
    Analyzer, _extract_json,
)
from insight_aitest.modules.testcase.persistence.models import CaseType, TestType


def _cfg():
    from insight_aitest.platform.services.llm.config import LLMConfig
    return LLMConfig(llm_api_key="k", embed_dim=4)


def test_analyze_returns_points():
    retriever = MagicMock()
    retriever.retrieve.return_value = []
    llm = MagicMock()
    llm.chat.return_value = (
        '```json\n[{"id":"tp-1","summary":"登录正向","suggested_type":"functional",'
        '"suggested_design":"positive","rationale":"需求3.2"}]\n```')
    az = Analyzer(retriever, llm, _cfg())
    points = az.analyze("核心功能", document_ids=None)
    assert len(points) == 1
    assert points[0].summary == "登录正向"
    assert points[0].suggested_type == CaseType.FUNCTIONAL
    assert points[0].suggested_design == TestType.POSITIVE


def test_analyze_parse_fail_returns_empty():
    retriever = MagicMock()
    retriever.retrieve.return_value = []
    llm = MagicMock()
    llm.chat.return_value = "这不是JSON"
    az = Analyzer(retriever, llm, _cfg())
    assert az.analyze("x", document_ids=None) == []


def test_analyze_retriever_error_degrades():
    retriever = MagicMock()
    retriever.retrieve.side_effect = RuntimeError("db down")
    llm = MagicMock()
    llm.chat.return_value = "[]"
    az = Analyzer(retriever, llm, _cfg())
    assert az.analyze("x", document_ids=None) == []


def test_analyze_skips_bad_entries():
    retriever = MagicMock()
    retriever.retrieve.return_value = []
    llm = MagicMock()
    llm.chat.return_value = (
        '[{"id":"tp-1","summary":"好的","suggested_type":"functional","suggested_design":"positive"},'
        '{"summary":"无id但有summary","suggested_type":"bad_type"},'  # bad_type → ValueError 跳过
        '"not_a_dict"]')
    az = Analyzer(retriever, llm, _cfg())
    points = az.analyze("x", document_ids=None)
    assert len(points) == 1
    assert points[0].summary == "好的"


def test_extract_json_clean_array():
    assert _extract_json('[{"a":1}]') == [{"a": 1}]


def test_extract_json_code_block():
    assert _extract_json('```\n[1,2,3]\n```') == [1, 2, 3]


def test_extract_json_embedded_in_prose():
    assert _extract_json('结果是 [{"x":true}] 完成') == [{"x": True}]


def test_extract_json_garbage():
    assert _extract_json("完全没有结构的内容") is None


def test_extract_json_object():
    assert _extract_json('{"a":1}') == {"a": 1}


def test_analyze_normalizes_ui_and_api_to_functional():
    """UI 和接口类型测试点应归并到 functional 功能用例。"""
    retriever = MagicMock()
    retriever.retrieve.return_value = []
    llm = MagicMock()
    llm.chat.return_value = (
        '[{"id":"tp-1","summary":"按钮点击交互","suggested_type":"ui","suggested_design":"positive"},'
        '{"id":"tp-2","summary":"登录接口鉴权","suggested_type":"api","suggested_design":"negative"},'
        '{"id":"tp-3","summary":"压测并发","suggested_type":"performance","suggested_design":"edge"}]'
    )
    az = Analyzer(retriever, llm, _cfg())
    points = az.analyze("全量测试", document_ids=None)
    assert len(points) == 3
    assert points[0].suggested_type == CaseType.FUNCTIONAL
    assert points[1].suggested_type == CaseType.FUNCTIONAL
    assert points[2].suggested_type == CaseType.PERFORMANCE


def test_analyze_parses_optional_module():
    """Analyzer 应正确解析可选 module 字段（缺失时默认为空串）。"""
    retriever = MagicMock()
    retriever.retrieve.return_value = []
    llm = MagicMock()
    llm.chat.return_value = (
        '[{"id":"tp-1","module":"模糊特效","summary":"启用模糊","suggested_type":"functional","suggested_design":"positive"},'
        '{"id":"tp-2","summary":"无模块测试点","suggested_type":"functional","suggested_design":"negative"}]'
    )
    az = Analyzer(retriever, llm, _cfg())
    points = az.analyze("特效测试", document_ids=None)
    assert len(points) == 2
    assert points[0].module == "模糊特效"
    assert points[1].module == ""
