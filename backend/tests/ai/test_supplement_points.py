# -*- coding: utf-8 -*-
"""增量补充测试点测试：Analyzer.analyze_supplement 与 POST /tasks/{id}/supplement-points。"""
from __future__ import annotations

import json

from fastapi import FastAPI
from fastapi.testclient import TestClient

from insight_aitest.modules.testcase.generator.analyzer import Analyzer
from insight_aitest.platform.services.llm.config import LLMConfig


class _FakeRetriever:
    def __init__(self, chunks=None):
        self.calls: list[dict] = []
        self._chunks = chunks or []

    def retrieve(self, query, document_ids=None, project_id=None, exclude_document_ids=None):
        self.calls.append(
            {
                "query": query,
                "document_ids": document_ids,
                "project_id": project_id,
                "exclude_document_ids": exclude_document_ids,
            }
        )
        return self._chunks


class _FakeLLM:
    def __init__(self, response: str):
        self._response = response
        self.prompts: list[str] = []

    def chat(self, messages, **kwargs):
        self.prompts.append(messages[-1]["content"] if messages else "")
        return self._response

    def stream_chat(self, messages, **kwargs):
        yield ""

    def embed(self, texts):
        return [[0.1] * 4 for _ in texts]

    def embed_query(self, text):
        return [0.1] * 4


def test_analyzer_supplement_dedup_and_id_collision():
    """analyze_supplement 应过滤与已有测试点重复的 summary，并解决 ID 冲突。"""
    existing = [
        {
            "id": "tp-1",
            "summary": "账密正常登录成功",
            "suggested_type": "functional",
            "suggested_design": "positive",
        },
        {
            "id": "tp-add-1",
            "summary": "空密码提示错误",
            "suggested_type": "functional",
            "suggested_design": "negative",
        },
    ]
    llm_raw = json.dumps(
        [
            {
                "id": "tp-1",
                "summary": "账密正常登录成功",  # 与已有重复，应被过滤
                "suggested_type": "functional",
                "suggested_design": "positive",
                "rationale": "重复",
            },
            {
                "id": "tp-add-1",  # 与已有 ID 冲突，应重分配不冲突 ID
                "summary": "并发登录请求限流校验",
                "suggested_type": "api",
                "suggested_design": "edge",
                "rationale": "响应补充并发限流",
            },
        ]
    )
    retriever = _FakeRetriever()
    llm = _FakeLLM(llm_raw)
    analyzer = Analyzer(retriever, llm, LLMConfig(llm_api_key="fake"))

    added = analyzer.analyze_supplement(
        supplement_text="补充并发登录限流场景",
        existing_points=existing,
        documents_text="登录需求文档",
        use_kb=False,
    )

    # use_kb=False 不应触发向量/KB检索
    assert retriever.calls == []
    # prompt 应包含已有测试点和补充说明
    assert "账密正常登录成功" in llm.prompts[0]
    assert "补充并发登录限流场景" in llm.prompts[0]
    assert "严禁重复" in llm.prompts[0]
    # 仅返回去重后的新增点，且 ID 不与已有冲突
    assert len(added) == 1
    assert added[0].summary == "并发登录请求限流校验"
    assert added[0].id not in {"tp-1", "tp-add-1"}


def _setup_app(tmp_path, monkeypatch, supplement_response: str):
    monkeypatch.setenv("INSIGHT_EYE_AI_LLM_API_KEY", "sk-test")
    monkeypatch.setenv("INSIGHT_EYE_AI_EMBED_DIM", "4")

    import insight_aitest.modules.ai.deps as deps
    import insight_aitest.modules.ai.persistence.database as ai_db_mod
    import insight_aitest.modules.testcase.deps as tc_deps
    import insight_aitest.modules.testcase.persistence.database as tc_db_mod
    import insight_aitest.platform.services.kb.deps as kb_deps

    deps._db = None
    deps._agent = None
    deps._planner = None
    kb_deps._llm_config = None
    kb_deps._kb_db = None
    kb_deps._llm = None
    kb_deps._vector_store = None
    kb_deps._retriever = None
    kb_deps._config_file = None
    tc_deps._tc_db = None

    cfg = deps.get_config()
    cfg.db_path = str(tmp_path / "kb.db")
    cfg.docs_dir = str(tmp_path / "docs")
    deps._db = ai_db_mod.AIDatabase(str(tmp_path / "ai.db"))
    tc_deps._tc_db = tc_db_mod.TestCaseDatabase(str(tmp_path / "tc.db"))

    fake_llm = _FakeLLM(supplement_response)
    kb_deps._llm = fake_llm
    kb_deps._llm_config = cfg
    kb_deps._retriever = _FakeRetriever()

    from insight_aitest.modules.ai.routes import router as ai_router

    app = FastAPI()
    app.include_router(ai_router, prefix="/api/modules/ai")
    return TestClient(app), deps._db


def test_supplement_points_endpoint_merges_and_persists(tmp_path, monkeypatch):
    """POST /tasks/{id}/supplement-points 保留现有测试点、增量追加并持久化到 DB。"""
    supplement_json = json.dumps(
        [
            {
                "id": "tp-add-1",
                "summary": "接口超时重试3次后返回降级提示",
                "suggested_type": "api",
                "suggested_design": "edge",
                "rationale": "用户补充超时重试要求",
            }
        ]
    )
    c, db = _setup_app(tmp_path, monkeypatch, supplement_json)
    task_id = db.create_task("测试登录", project_id=1)
    existing = [
        {
            "id": "tp-1",
            "summary": "正常登录成功",
            "suggested_type": "functional",
            "suggested_design": "positive",
            "rationale": "基础路径",
        }
    ]
    db.update_task_test_points(task_id, existing)

    r = c.post(
        f"/api/modules/ai/tasks/{task_id}/supplement-points",
        json={
            "supplement_text": "补充接口超时重试场景",
            "existing_points": existing,
        },
    )
    assert r.status_code == 200
    body = r.json()
    assert body["added_count"] == 1
    assert body["total"] == 2
    assert body["test_points"][0]["summary"] == "正常登录成功"
    assert body["test_points"][1]["summary"] == "接口超时重试3次后返回降级提示"

    # 验证持久化到 task.result_json
    task = db.get_task(task_id)
    steps = (task.result_json or {}).get("steps") or []
    assert len(steps) == 1
    assert len(steps[0]["test_points"]) == 2


def test_supplement_points_validation_and_404(tmp_path, monkeypatch):
    """不存在的 task 返回 404，空白补充文本返回 400。"""
    c, db = _setup_app(tmp_path, monkeypatch, "[]")
    r_missing = c.post(
        "/api/modules/ai/tasks/99999/supplement-points",
        json={"supplement_text": "补充边界值"},
    )
    assert r_missing.status_code == 404

    task_id = db.create_task("测试")
    r_blank = c.post(
        f"/api/modules/ai/tasks/{task_id}/supplement-points",
        json={"supplement_text": "   "},
    )
    assert r_blank.status_code == 400
