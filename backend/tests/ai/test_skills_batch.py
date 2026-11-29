# tests/ai/test_skills_batch.py
# -*- coding: utf-8 -*-
"""extract_test_points / write_cases_batch skill 测试。"""
from unittest.mock import MagicMock

from insight_aitest.modules.ai.agent.skills import SKILLS, SkillContext


class FakeLLM:
    def __init__(self, response: str = ""):
        self._response = response
        self.calls = []
    def chat(self, messages, **kwargs):
        self.calls.append(messages)
        return self._response


def _make_ctx(llm_response: str = "") -> SkillContext:
    return SkillContext(
        llm=FakeLLM(llm_response),
        config=MagicMock(chat_model="fake-model"),
        retriever=MagicMock(),
        generator=MagicMock(),
        case_db=MagicMock(),
        project_id=1,
        version_id=2,
    )


def test_extract_test_points_uses_analyzer(monkeypatch):
    """_extract_test_points 统一走 Analyzer.analyze()（删除分叉 prompt 后）。

    旧测试直接喂 FakeLLM JSON；现在 skill 改为调 get_analyzer().analyze()，
    故 mock get_analyzer 返回 TestPoint 列表，验证序列化输出。
    """
    from insight_aitest.modules.testcase.generator.analyzer import TestPoint
    from insight_aitest.modules.testcase.persistence.models import CaseType, TestType

    fake_analyzer = MagicMock()
    fake_analyzer.analyze.return_value = [
        TestPoint(id="tp1", summary="正确账密登录", suggested_type=CaseType.FUNCTIONAL,
                  suggested_design=TestType.POSITIVE, rationale="登录正向"),
        TestPoint(id="tp2", summary="空密码登录", suggested_type=CaseType.FUNCTIONAL,
                  suggested_design=TestType.NEGATIVE, rationale="异常分支"),
    ]
    monkeypatch.setattr(
        "insight_aitest.modules.testcase.deps.get_analyzer",
        lambda: fake_analyzer,
    )

    ctx = _make_ctx()
    skill = SKILLS["extract_test_points"]
    result = skill.execute({"query": "登录功能", "document_ids": [1]}, ctx)
    assert result["count"] == 2
    assert result["test_points"][0]["summary"] == "正确账密登录"
    # 字段统一为新结构（不应有旧字段）
    assert "suggested_type" in result["test_points"][0]
    assert "description" not in result["test_points"][0]
    fake_analyzer.analyze.assert_called_once_with("登录功能", document_ids=[1])


def test_extract_test_points_empty_on_no_points(monkeypatch):
    """Analyzer 返回空 → count=0 + 空 test_points（无 error 键，统一走 analyze）。"""
    fake_analyzer = MagicMock()
    fake_analyzer.analyze.return_value = []
    monkeypatch.setattr(
        "insight_aitest.modules.testcase.deps.get_analyzer",
        lambda: fake_analyzer,
    )

    ctx = _make_ctx()
    skill = SKILLS["extract_test_points"]
    result = skill.execute({"query": "登录功能"}, ctx)
    assert result["count"] == 0
    assert result["test_points"] == []


def test_write_cases_batch_generates_all(tmp_path):
    """分批生成：每个测试点生成一条用例。"""
    from insight_aitest.modules.testcase.persistence.database import TestCaseDatabase
    from insight_aitest.modules.testcase.persistence.models import TestCase, CaseType, CaseStatus, CasePriority, TestType

    case_db = TestCaseDatabase(str(tmp_path / "tc.db"))

    def fake_generate(point, **kwargs):
        return TestCase(
            title=f"用例-{point}", type=CaseType.FUNCTIONAL, description="用例描述",
            priority=CasePriority.P1, status=CaseStatus.DRAFT, test_design=TestType.POSITIVE,
            preconditions="无", content={"steps": [{"no": 1, "action": "操作", "data": ""}], "expected": "预期"}, tags=[],
        )

    ctx = SkillContext(
        llm=FakeLLM(), config=MagicMock(chat_model="fake-model"),
        retriever=MagicMock(), generator=MagicMock(generate=fake_generate),
        case_db=case_db, project_id=1, version_id=2,
    )

    test_points = [
        {"id": "tp1", "description": "登录", "type_hint": "functional", "design_hint": "positive"},
        {"id": "tp2", "description": "登出", "type_hint": "functional", "design_hint": "positive"},
        {"id": "tp3", "description": "锁定", "type_hint": "functional", "design_hint": "negative"},
    ]
    skill = SKILLS["write_cases_batch"]
    result = skill.execute({"test_points": test_points, "task_id": 42}, ctx)

    assert result["generated"] == 3
    assert result["failed"] == 0
    assert len(result["case_ids"]) == 3
    assert result["batch_id"].startswith("batch-42-")
    cases = case_db.list_cases_by_batch(result["batch_id"])
    assert len(cases) == 3
    assert all(c.task_id == 42 for c in cases)
    # 质量自检后合格用例被标记为 ai:validated:（原 ai:batch: 被 update_case 覆盖）
    assert all(c.source.startswith("ai:validated:") for c in cases)


def test_write_cases_batch_skips_failed(tmp_path):
    """单个生成失败不中断，记录 failed。"""
    from insight_aitest.modules.testcase.persistence.database import TestCaseDatabase
    from insight_aitest.modules.testcase.persistence.models import TestCase, CaseType, CaseStatus, CasePriority

    case_db = TestCaseDatabase(str(tmp_path / "tc.db"))
    call_count = {"n": 0}

    def fake_generate(point, **kwargs):
        call_count["n"] += 1
        if call_count["n"] == 2:
            raise RuntimeError("LLM 返回非法 content")
        return TestCase(
            title="用例", type=CaseType.FUNCTIONAL, description="",
            priority=CasePriority.P1, status=CaseStatus.DRAFT, test_design="positive",
            preconditions="", content={"steps": []}, tags=[],
        )

    ctx = SkillContext(
        llm=FakeLLM(), config=MagicMock(chat_model="fake"),
        retriever=MagicMock(), generator=MagicMock(generate=fake_generate),
        case_db=case_db, project_id=1, version_id=2,
    )
    skill = SKILLS["write_cases_batch"]
    result = skill.execute({
        "test_points": [
            {"id": "tp1", "description": "a", "type_hint": "functional", "design_hint": "positive"},
            {"id": "tp2", "description": "b", "type_hint": "functional", "design_hint": "positive"},
            {"id": "tp3", "description": "c", "type_hint": "functional", "design_hint": "positive"},
        ],
        "task_id": 7,
    }, ctx)
    assert result["generated"] == 2
    assert result["failed"] == 1


def test_write_cases_batch_normalizes_ui_and_api_to_functional(tmp_path):
    """write_cases_batch 应将 ui / api 类型的测试点归并到 functional。"""
    from insight_aitest.modules.testcase.persistence.database import TestCaseDatabase
    from insight_aitest.modules.testcase.persistence.models import TestCase, CaseType, CaseStatus, CasePriority

    case_db = TestCaseDatabase(str(tmp_path / "tc_norm.db"))
    seen_types = []

    def fake_generate(point, **kwargs):
        seen_types.append(point.suggested_type)
        return TestCase(
            title=f"用例-{point.summary}", type=point.suggested_type, description="描述",
            priority=CasePriority.P2, status=CaseStatus.DRAFT, test_design=point.suggested_design,
            preconditions="无", content={"steps": [{"no": 1, "action": "操作", "data": ""}], "expected": "成功"},
        )

    ctx = SkillContext(
        llm=FakeLLM(), config=MagicMock(chat_model="fake"),
        retriever=MagicMock(), generator=MagicMock(generate=fake_generate),
        case_db=case_db, project_id=1, version_id=2,
    )
    skill = SKILLS["write_cases_batch"]
    result = skill.execute({
        "test_points": [
            {"id": "tp1", "summary": "UI 弹窗交互", "suggested_type": "ui", "suggested_design": "positive"},
            {"id": "tp2", "summary": "接口返回校验", "suggested_type": "api", "suggested_design": "negative"},
        ],
        "task_id": 9,
    }, ctx)
    assert result["generated"] == 2
    assert seen_types == [CaseType.FUNCTIONAL, CaseType.FUNCTIONAL]


async def test_write_cases_batch_emits_progress_events(tmp_path):
    """_write_cases_batch 应推送开始、逐条完成、质量自检等 progress 事件。"""
    import asyncio
    from insight_aitest.modules.testcase.persistence.database import TestCaseDatabase
    from insight_aitest.modules.testcase.persistence.models import TestCase, CaseType, CaseStatus, CasePriority

    case_db = TestCaseDatabase(str(tmp_path / "tc_prog.db"))
    queue: asyncio.Queue = asyncio.Queue()
    loop = asyncio.get_running_loop()

    def fake_generate(point, **kwargs):
        return TestCase(
            title=f"用例-{point.summary}", type=CaseType.FUNCTIONAL, description="描述",
            priority=CasePriority.P2, status=CaseStatus.DRAFT, test_design=point.suggested_design,
            preconditions="无", content={"steps": [{"no": 1, "action": "操作", "data": ""}], "expected": "成功"},
        )

    ctx = SkillContext(
        llm=FakeLLM(), config=MagicMock(chat_model="fake"),
        retriever=MagicMock(), generator=MagicMock(generate=fake_generate),
        case_db=case_db, project_id=1, version_id=2,
        queue=queue, _loop=loop,
    )
    skill = SKILLS["write_cases_batch"]
    result = await asyncio.to_thread(
        skill.execute,
        {
            "test_points": [
                {"id": "tp1", "summary": "点1", "suggested_type": "functional", "suggested_design": "positive"},
                {"id": "tp2", "summary": "点2", "suggested_type": "functional", "suggested_design": "negative"},
            ],
            "task_id": 11,
        },
        ctx,
    )
    assert result["generated"] == 2

    events = []
    while not queue.empty():
        events.append(queue.get_nowait())
    progress_payloads = [e.data for e in events if e.type == "progress"]
    assert any(p.get("stage") == "generating" and p.get("current") == 0 for p in progress_payloads)
    assert any(p.get("stage") == "generating" and p.get("current") == 2 and p.get("generated") == 2 for p in progress_payloads)
    assert any(p.get("stage") == "validating" for p in progress_payloads)


def test_write_cases_batch_uses_grouped_generate_batch(tmp_path):
    """支持 generate_batch 时应按模块分批调用 generate_batch 并落库全部用例。"""
    from insight_aitest.modules.testcase.persistence.database import TestCaseDatabase
    from insight_aitest.modules.testcase.persistence.models import (
        TestCase, CaseType, CaseStatus, CasePriority,
    )

    case_db = TestCaseDatabase(str(tmp_path / "tc_micro.db"))
    batch_calls = []

    def fake_generate_batch(points, **kwargs):
        batch_calls.append([p.id for p in points])
        return [
            (
                p,
                TestCase(
                    title=f"用例-{p.summary}",
                    type=p.suggested_type,
                    description=f"验证{p.summary}",
                    priority=CasePriority.P2,
                    status=CaseStatus.DRAFT,
                    test_design=p.suggested_design,
                    preconditions="无",
                    content={"steps": [{"no": 1, "action": "执行", "data": ""}], "expected": "预期达成"},
                    tags=[],
                ),
            )
            for p in points
        ]

    gen = MagicMock()
    gen.generate_batch = fake_generate_batch
    ctx = SkillContext(
        llm=FakeLLM(),
        config=MagicMock(chat_model="fake-model"),
        retriever=MagicMock(),
        generator=gen,
        case_db=case_db,
        project_id=1,
        version_id=2,
    )
    test_points = [
        {"id": "a1", "module": "模糊", "summary": "模糊1", "suggested_type": "functional", "suggested_design": "positive"},
        {"id": "a2", "module": "模糊", "summary": "模糊2", "suggested_type": "functional", "suggested_design": "boundary"},
        {"id": "b1", "module": "遮罩", "summary": "遮罩1", "suggested_type": "functional", "suggested_design": "positive"},
        {"id": "b2", "module": "遮罩", "summary": "遮罩2", "suggested_type": "functional", "suggested_design": "negative"},
        {"id": "b3", "module": "遮罩", "summary": "遮罩3", "suggested_type": "functional", "suggested_design": "edge"},
    ]
    res = SKILLS["write_cases_batch"].execute({"test_points": test_points, "task_id": 88}, ctx)
    assert res["generated"] == 5
    assert res["failed"] == 0
    assert sorted(batch_calls) == [["a1", "a2"], ["b1", "b2", "b3"]]
    assert len(case_db.list_cases_by_batch(res["batch_id"])) == 5
