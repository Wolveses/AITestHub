# -*- coding: utf-8 -*-
"""生成器测试（mock LLM）。"""
from unittest.mock import MagicMock

from insight_aitest.modules.testcase.generator.analyzer import TestPoint
from insight_aitest.modules.testcase.generator.generator import Generator
from insight_aitest.modules.testcase.persistence.models import (
    CaseStatus, CaseType, TestType,
)


def _cfg():
    from insight_aitest.platform.services.llm.config import LLMConfig
    return LLMConfig(llm_api_key="k", embed_dim=4, chat_model="glm-4-flash")


def _point(design=TestType.POSITIVE):
    return TestPoint(id="tp-1", summary="登录", suggested_type=CaseType.FUNCTIONAL,
                     suggested_design=design, rationale="r")


def test_generate_functional():
    retriever = MagicMock()
    retriever.retrieve.return_value = []
    llm = MagicMock()
    llm.chat.return_value = (
        '{"title":"登录正向测试","description":"验证正常登录","preconditions":"已开登录页",'
        '"content":{"steps":[{"no":1,"action":"输入手机号","data":"13800"}],"expected":"登录成功"}}')
    gen = Generator(retriever, llm, _cfg())
    case = gen.generate(_point(), document_ids=None)
    assert case.title == "登录正向测试"
    assert case.type == CaseType.FUNCTIONAL
    assert case.test_design == TestType.POSITIVE
    assert case.status == CaseStatus.DRAFT
    assert case.content["expected"] == "登录成功"
    assert case.source == "ai:glm-4-flash"
    assert case.preconditions == "已开登录页"


def test_generate_negative_design():
    """test_design=异常 时 prompt 应含异常约束。"""
    retriever = MagicMock()
    retriever.retrieve.return_value = []
    llm = MagicMock()
    llm.chat.return_value = '{"title":"x","content":{"steps":[],"expected":"x"}}'
    gen = Generator(retriever, llm, _cfg())
    gen.generate(_point(design=TestType.NEGATIVE), document_ids=None)
    prompt = llm.chat.call_args[0][0][0]["content"]
    assert "异常" in prompt or "反向" in prompt


def test_generate_parse_fail():
    """LLM 输出非法 JSON：返回空 content + source 标记失败。"""
    retriever = MagicMock()
    retriever.retrieve.return_value = []
    llm = MagicMock()
    llm.chat.return_value = "乱七八糟不是json"
    gen = Generator(retriever, llm, _cfg())
    case = gen.generate(_point(), document_ids=None)
    assert case.content == {}
    assert case.source == "ai:failed"
    assert case.status == CaseStatus.DRAFT


def test_generate_override_type_and_design():
    """override_type/override_design 覆盖建议值。"""
    retriever = MagicMock()
    retriever.retrieve.return_value = []
    llm = MagicMock()
    llm.chat.return_value = '{"title":"x","content":{"base_url":"http://a","steps":[]}}'
    gen = Generator(retriever, llm, _cfg())
    case = gen.generate(_point(), document_ids=None,
                        override_type="api", override_design="boundary")
    assert case.type == CaseType.API
    assert case.test_design == TestType.BOUNDARY


def test_generate_retriever_error_degrades():
    """retriever 异常时降级为空检索，仍能生成。"""
    retriever = MagicMock()
    retriever.retrieve.side_effect = RuntimeError("down")
    llm = MagicMock()
    llm.chat.return_value = '{"title":"x","content":{"steps":[],"expected":"y"}}'
    gen = Generator(retriever, llm, _cfg())
    case = gen.generate(_point(), document_ids=None)
    assert case.title == "x"  # 仍生成了


def test_generate_invalid_content_marked():
    """LLM 输出能解析 JSON 但 content 不符 schema（如 ui 缺 base_url）：标记 ai:invalid。
    仍保留 content 供用户手动修，不谎称成功。"""
    retriever = MagicMock()
    retriever.retrieve.return_value = []
    llm = MagicMock()
    # ui content 缺 base_url（validate_content("ui", ...) 返回 False）
    llm.chat.return_value = '{"title":"x","content":{"steps":[{"kind":"action","action":"点击"}]}}'
    gen = Generator(retriever, llm, _cfg())
    case = gen.generate(_point(), document_ids=None, override_type="ui")
    assert case.type == CaseType.UI
    assert case.source == "ai:invalid"
    assert case.content.get("steps")  # content 仍保留


def test_generate_valid_content_not_marked_invalid():
    """valid content（functional 有 steps+expected）不应标记 invalid。"""
    retriever = MagicMock()
    retriever.retrieve.return_value = []
    llm = MagicMock()
    llm.chat.return_value = (
        '{"title":"x","content":{"steps":[{"no":1,"action":"点击"}],"expected":"成功"}}')
    gen = Generator(retriever, llm, _cfg())
    case = gen.generate(_point(), document_ids=None)
    assert case.source == "ai:glm-4-flash"


# ---- P1-D：激活 api/ui 用例生成 ----


def test_generate_api_full_fields():
    """api 用例生成：content 含 executor 消费的全字段（base_url/steps/assertions/extract）。"""
    retriever = MagicMock()
    retriever.retrieve.return_value = []
    llm = MagicMock()
    llm.chat.return_value = (
        '{"title":"登录接口测试","description":"验证登录API","preconditions":"服务可用",'
        '"content":{"base_url":"https://api.example.com","steps":['
        '{"method":"POST","path":"/v1/login","headers":{"Content-Type":"application/json"},'
        '"body":{"username":"admin","password":"123456"},'
        '"assertions":[{"type":"status_code","expected":200},{"type":"jsonpath","path":"$.code","expected":0}],'
        '"extract":{"token":"$.data.token"}}]}}')
    gen = Generator(retriever, llm, _cfg())
    case = gen.generate(_point(), document_ids=None, override_type="api")
    assert case.type == CaseType.API
    content = case.content
    assert content["base_url"] == "https://api.example.com"
    step = content["steps"][0]
    assert step["method"] == "POST"
    assert step["path"] == "/v1/login"
    assert step["body"]["username"] == "admin"
    assert any(a["type"] == "status_code" for a in step["assertions"])
    assert any(a["type"] == "jsonpath" for a in step["assertions"])
    assert step["extract"]["token"] == "$.data.token"


def test_generate_ui_full_fields():
    """ui 用例生成：content 含 base_url + kind=action/assert/extract 三类步骤。"""
    retriever = MagicMock()
    retriever.retrieve.return_value = []
    llm = MagicMock()
    llm.chat.return_value = (
        '{"title":"登录页UI测试","description":"验证登录流程","preconditions":"浏览器就绪",'
        '"content":{"base_url":"https://example.com","steps":['
        '{"kind":"action","action":"在登录页输入用户名admin和密码123456，点击登录"},'
        '{"kind":"assert","assert":"页面显示用户头像"},'
        '{"kind":"extract","extract":{"userName":"页面右上角用户名"}}]}}')
    gen = Generator(retriever, llm, _cfg())
    case = gen.generate(_point(), document_ids=None, override_type="ui")
    assert case.type == CaseType.UI
    content = case.content
    assert content["base_url"] == "https://example.com"
    kinds = [s.get("kind") for s in content["steps"]]
    assert "action" in kinds
    assert "assert" in kinds
    assert "extract" in kinds


def test_generate_api_prompt_has_type_instruction():
    """api 类型 prompt 应含 base_url 必填 + assertions/extract 指导。"""
    retriever = MagicMock()
    retriever.retrieve.return_value = []
    llm = MagicMock()
    llm.chat.return_value = '{"title":"x","content":{"base_url":"http://a","steps":[]}}'
    gen = Generator(retriever, llm, _cfg())
    gen.generate(_point(), document_ids=None, override_type="api")
    prompt = llm.chat.call_args[0][0][0]["content"]
    assert "base_url 必填" in prompt
    assert "jsonpath" in prompt
    assert "extract" in prompt


def test_generate_ui_prompt_has_type_instruction():
    """ui 类型 prompt 应含 base_url 必填 + kind 三类指导。"""
    retriever = MagicMock()
    retriever.retrieve.return_value = []
    llm = MagicMock()
    llm.chat.return_value = '{"title":"x","content":{"base_url":"http://a","steps":[]}}'
    gen = Generator(retriever, llm, _cfg())
    gen.generate(_point(), document_ids=None, override_type="ui")
    prompt = llm.chat.call_args[0][0][0]["content"]
    assert "base_url 必填" in prompt
    assert "kind=action" in prompt
    assert "kind=assert" in prompt
    assert "kind=extract" in prompt


def test_group_test_points_splits_by_type_module_and_balances():
    """分组策略：按类型隔离 → 按模块/语义聚簇 → 大组均分 & 单条碎尾合并。"""
    from insight_aitest.modules.testcase.generator.generator import group_test_points

    pts = []
    # 10 个同模块功能测试点 -> 应均分为 4 + 3 + 3
    for i in range(10):
        pts.append(
            TestPoint(
                id=f"blur-{i}",
                summary=f"模糊特效测试点{i}",
                suggested_type=CaseType.FUNCTIONAL,
                suggested_design=TestType.POSITIVE if i % 2 == 0 else TestType.BOUNDARY,
                rationale="r",
                module="模糊特效",
            )
        )
    # 5 个同模块功能测试点 -> 不超 max_batch_size=5，保持 1 组 5 条
    for i in range(5):
        pts.append(
            TestPoint(
                id=f"mask-{i}",
                summary=f"遮罩参数测试点{i}",
                suggested_type=CaseType.FUNCTIONAL,
                suggested_design=TestType.POSITIVE,
                rationale="r",
                module="遮罩参数",
            )
        )
    # 2 个不同孤立单点模块 -> 合并到同一个兜底小批
    pts.append(
        TestPoint(
            id="s-1", summary="快捷键支持空格暂停",
            suggested_type=CaseType.FUNCTIONAL, suggested_design=TestType.POSITIVE,
            rationale="r", module="快捷键",
        )
    )
    pts.append(
        TestPoint(
            id="s-2", summary="窗口缩放保持比例",
            suggested_type=CaseType.FUNCTIONAL, suggested_design=TestType.EDGE,
            rationale="r", module="窗口缩放",
        )
    )
    # 2 个性能测试点 -> 独立分桶，绝不与 functional 混批
    pts.append(
        TestPoint(
            id="perf-1", summary="连续切换帧率稳定",
            suggested_type=CaseType.PERFORMANCE, suggested_design=TestType.POSITIVE,
            rationale="r", module="播放性能",
        )
    )
    pts.append(
        TestPoint(
            id="perf-2", summary="长时间播放内存无泄漏",
            suggested_type=CaseType.PERFORMANCE, suggested_design=TestType.EDGE,
            rationale="r", module="播放性能",
        )
    )

    batches = group_test_points(pts, batch_size=4, max_batch_size=5)
    sizes = [len(b) for b in batches]
    assert sizes == [4, 3, 3, 5, 2, 2]
    # 每批内 suggested_type 唯一
    for b in batches:
        assert len({p.suggested_type for p in b}) == 1
    assert batches[-1][0].suggested_type == CaseType.PERFORMANCE


def test_group_test_points_clusters_without_explicit_module():
    """无显式 module 时，应按前缀/关键词聚簇而非机械切分。"""
    from insight_aitest.modules.testcase.generator.generator import group_test_points

    pts = [
        TestPoint(id="1", summary="画面裁剪_边界坐标验证", suggested_type=CaseType.FUNCTIONAL, suggested_design=TestType.BOUNDARY, rationale="r"),
        TestPoint(id="2", summary="音频淡入淡出时长校验", suggested_type=CaseType.FUNCTIONAL, suggested_design=TestType.POSITIVE, rationale="r"),
        TestPoint(id="3", summary="画面裁剪_宽高比例锁定", suggested_type=CaseType.FUNCTIONAL, suggested_design=TestType.POSITIVE, rationale="r"),
        TestPoint(id="4", summary="音频淡入淡出音量曲线校验", suggested_type=CaseType.FUNCTIONAL, suggested_design=TestType.BOUNDARY, rationale="r"),
    ]
    batches = group_test_points(pts, batch_size=4, max_batch_size=5)
    assert len(batches) == 2
    assert {p.id for p in batches[0]} == {"1", "3"}
    assert {p.id for p in batches[1]} == {"2", "4"}


def test_generate_batch_single_rag_and_llm_call():
    """generate_batch 对同批多个测试点仅调用 1 次检索 + 1 次 LLM。"""
    import json

    retriever = MagicMock()
    retriever.retrieve.return_value = []
    llm = MagicMock()
    llm.chat.return_value = json.dumps(
        [
            {
                "point_id": "tp-1",
                "title": "模糊程度设为50正常渲染",
                "description": "验证模糊正向效果",
                "preconditions": "已进入特效面板",
                "content": {"steps": [{"no": 1, "action": "设置模糊=50", "data": "50"}], "expected": "画面模糊程度为50"},
            },
            {
                "point_id": "tp-2",
                "title": "模糊程度超限拦截",
                "description": "验证模糊边界校验",
                "preconditions": "已进入特效面板",
                "content": {"steps": [{"no": 1, "action": "输入模糊=101", "data": "101"}], "expected": "禁止输入101"},
            },
        ],
        ensure_ascii=False,
    )
    gen = Generator(retriever, llm, _cfg())
    pts = [
        TestPoint(id="tp-1", summary="模糊正向", suggested_type=CaseType.FUNCTIONAL, suggested_design=TestType.POSITIVE, rationale="r", module="模糊"),
        TestPoint(id="tp-2", summary="模糊边界", suggested_type=CaseType.FUNCTIONAL, suggested_design=TestType.BOUNDARY, rationale="r", module="模糊"),
    ]
    pairs = gen.generate_batch(pts, document_ids=[8], documents_text="需求原文")
    assert len(pairs) == 2
    assert retriever.retrieve.call_count == 1
    assert llm.chat.call_count == 1
    assert pairs[0][1].title == "模糊程度设为50正常渲染"
    assert pairs[0][1].test_design == TestType.POSITIVE
    assert pairs[1][1].title == "模糊程度超限拦截"
    assert pairs[1][1].test_design == TestType.BOUNDARY


def test_generate_batch_missing_and_invalid_fallback_to_single():
    """批量响应缺漏或某条 schema 不合格时，仅对问题测试点单条回退。"""
    import json

    retriever = MagicMock()
    retriever.retrieve.return_value = []
    llm = MagicMock()
    batch_resp = json.dumps(
        [
            {
                "point_id": "tp-1",
                "title": "批量成功用例1",
                "description": "验证1",
                "preconditions": "无",
                "content": {"steps": [{"no": 1, "action": "操作1", "data": ""}], "expected": "预期1"},
            },
            {
                "point_id": "tp-2",
                "title": "空步骤不合格用例2",
                "description": "验证2",
                "preconditions": "无",
                "content": {"steps": [], "expected": ""},
            },
            # 故意遗漏 tp-3
        ],
        ensure_ascii=False,
    )
    single_resp_2 = json.dumps(
        {
            "title": "单条兜底修复用例2",
            "description": "兜底2",
            "preconditions": "无",
            "content": {"steps": [{"no": 1, "action": "补齐操作2", "data": ""}], "expected": "补齐预期2"},
        },
        ensure_ascii=False,
    )
    single_resp_3 = json.dumps(
        {
            "title": "单条兜底补齐用例3",
            "description": "兜底3",
            "preconditions": "无",
            "content": {"steps": [{"no": 1, "action": "补齐操作3", "data": ""}], "expected": "补齐预期3"},
        },
        ensure_ascii=False,
    )
    llm.chat.side_effect = [batch_resp, single_resp_2, single_resp_3]

    gen = Generator(retriever, llm, _cfg())
    pts = [
        TestPoint(id="tp-1", summary="点1", suggested_type=CaseType.FUNCTIONAL, suggested_design=TestType.POSITIVE, rationale="r"),
        TestPoint(id="tp-2", summary="点2", suggested_type=CaseType.FUNCTIONAL, suggested_design=TestType.NEGATIVE, rationale="r"),
        TestPoint(id="tp-3", summary="点3", suggested_type=CaseType.FUNCTIONAL, suggested_design=TestType.BOUNDARY, rationale="r"),
    ]
    pairs = gen.generate_batch(pts)
    assert [c.title for _, c in pairs] == ["批量成功用例1", "单条兜底修复用例2", "单条兜底补齐用例3"]
    assert llm.chat.call_count == 3  # 1 批 + 2 条单独兜底
