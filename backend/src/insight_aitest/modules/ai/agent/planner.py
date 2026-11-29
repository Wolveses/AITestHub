# -*- coding: utf-8 -*-
"""Agent Plan 生成器（子项目2 + 全自主增强）。

三阶段规划：
1. understand：阅读用户意图 + 上传文件 → 需求摘要
2. propose_strategies：基于摘要 → 测试策略选项
3. generate_plan：兼容旧流程，意图 → plan（用于无文件场景或降级）

复用 testcase/analyzer 的 _extract_json 容错解析器。
"""

from __future__ import annotations

from typing import Iterator, TYPE_CHECKING

from insight_aitest.modules.ai.agent.skills import SKILLS, get_skill_catalog
from insight_aitest.modules.testcase.generator.analyzer import _extract_json

if TYPE_CHECKING:
    from insight_aitest.platform.services.llm.client import LLMClient
    from insight_aitest.platform.services.llm.config import LLMConfig


# ===== Prompts =====

_PLAN_PROMPT = """你是一个资深测试 Agent 的规划器。用户给了你一个测试任务，请制定一个工作计划。

可用能力（skill）：
{catalog}

规则：
1. 只能使用上面列出的 skill，不要编造不存在的 skill
2. 一般先用 rag_search 检索知识库获取上下文，再生成用例
3. 生成用例后，建议用 execute_api_case（接口）/ execute_ui_case（UI）执行验证，形成闭环
4. 引用上一步生成的用例时，case_id 用 "$prev"（executor 自动解析为上一步的 case_id）
5. 想让执行失败时自动修复，在该 step 加 "loop": {{"enabled": true, "max_fixes": 2}}（仅 API 用例可自动修复，UI 用例失败只分析不修复）
6. 需要批量执行/回归验证时，用 run_api_suite 把多条用例打包成套件执行（自动检测回归）
7. 接口需要多组数据测试（边界值/等价类）时，用 generate_data_driven_api_case 生成 + execute_data_driven_api_case 执行（一条用例覆盖多组数据）
8. 有 UI 截图时可用 write_ui_case_from_image 生成 UI 用例（params 需带 images base64 数组 + base_url）
9. 输出一个 JSON 数组，每个元素代表一个步骤
10. 每个 step 的 params 根据用户意图填充合理值

用户任务：{intent}

请直接输出 JSON 数组（不要额外解释）：
[{{"skill": "skill_id", "desc": "步骤描述", "params": {{...}}}}]"""


_UNDERSTAND_PROMPT = """你是一个资深测试 Agent。用户给了你一个测试任务，并上传了相关文档（也可能未上传文档）。请阅读以下材料，首先分析用户意图，再理解测试范围。

用户意图：{intent}

上传的文档内容：
{documents}

意图分类规则：
1. greeting_or_empty: 用户输入仅为日常问候（如"你好"、"hi"、"在吗"、"早上好"）、礼貌用语、无意义字符或空泛寒暄，且没有上传有效需求文档。此时无法执行测试任务。
2. case_generate: 用户希望基于输入的需求或上传的文档生成测试用例（功能用例、性能用例等）。
3. case_review: 用户提供了已有的测试用例，希望进行用例评审、质量分析、补充边界或优化建议。
4. test_execute: 用户希望执行接口测试、UI测试或自动化测试套件。
5. other: 其它明确的测试相关任务。

字段约束：
- intent_type 取值必须是 "greeting_or_empty"、"case_generate"、"case_review"、"test_execute"、"other" 之一。
- is_actionable 为布尔值（true 或 false）：当 intent_type 为 greeting_or_empty 或严重缺少被测目标时必须为 false；有明确测试任务目标时为 true。
- scope 为字符串数组：若不可执行（is_actionable 为 false）则填 []。

请分析并输出一个严格合法的 JSON 对象（不要包含 // 注释或额外解释）：
{{
  "intent_type": "case_generate",
  "is_actionable": true,
  "summary": "用2-3句话总结你理解的测试范围；若 is_actionable 为 false，则简明说明未提供具体的测试需求",
  "guidance": "当 is_actionable 为 false 时，给出友好的引导话术，提示用户提供功能需求、接口描述或上传 PRD/API 文档，并提示如果只想咨询或交流可切换至「对话模式」；若 is_actionable 为 true 则填空字符串''",
  "scope": ["测试范围1", "测试范围2", "测试范围3"],
  "doc_types": {{
    "has_prd": true,
    "has_api_doc": false,
    "has_ui_image": false,
    "detail": "简要说明：有哪些文档，分别是什么类型（PRD需求文档/API接口文档/UI截图/其他）"
  }},
  "missing_for": {{
    "api_test": "若缺少接口文档，说明'需要接口文档（如Swagger/OpenAPI）才能生成可执行的接口用例'；若不缺则填''",
    "ui_test": "若缺少UI截图/设计稿，说明'需要UI截图或设计稿才能生成UI测试用例'；若不缺则填''"
  }}
}}"""


class Planner:
    """Agent 规划器：理解 → 默认全量测试设计策略 → 计划。"""

    def __init__(self, llm: "LLMClient", config: "LLMConfig") -> None:
        self.llm = llm
        self.config = config

    def _build_understand_result(
        self, data: dict | None, intent: str, documents: list[dict]
    ) -> dict:
        has_real_docs = any(d.get("content") and len(d["content"].strip()) > 10 for d in documents)
        intent_lower = intent.strip().lower()
        is_simple_greeting = (
            intent_lower
            in ("你好", "您好", "hi", "hello", "在吗", "嗨", "halo", "早上好", "晚上好", "下午好")
            and not has_real_docs
        )

        default_guidance = (
            "您好！当前处于任务模式。请提供具体的功能需求、接口说明，或上传 PRD/接口文档，"
            "以便我为您规划测试策略并生成用例；如果您只想咨询或交流，也可以切换到「💬 对话」模式。"
        )

        if not data or not isinstance(data, dict):
            if is_simple_greeting:
                return {
                    "intent_type": "greeting_or_empty",
                    "is_actionable": False,
                    "guidance": default_guidance,
                    "summary": "用户未提供具体测试需求（问候内容）",
                    "scope": [],
                    "doc_types": {},
                    "missing_for": {},
                }
            return {
                "intent_type": "case_generate",
                "is_actionable": True,
                "guidance": "",
                "summary": intent,
                "scope": [intent],
                "doc_types": {},
                "missing_for": {},
            }

        intent_type = str(data.get("intent_type", "case_generate")).strip()
        is_actionable = bool(data.get("is_actionable", True))

        if is_simple_greeting:
            intent_type = "greeting_or_empty"
            is_actionable = False

        guidance = data.get("guidance", "")
        if not is_actionable and not guidance:
            guidance = default_guidance

        return {
            "intent_type": intent_type,
            "is_actionable": is_actionable,
            "guidance": guidance,
            "summary": data.get("summary", intent),
            "scope": data.get("scope", []) if isinstance(data.get("scope"), list) else [],
            "doc_types": (
                data.get("doc_types", {}) if isinstance(data.get("doc_types"), dict) else {}
            ),
            "missing_for": (
                data.get("missing_for", {}) if isinstance(data.get("missing_for"), dict) else {}
            ),
        }

    # ===== 阶段 A：理解 =====

    def understand(self, intent: str, documents: list[dict]) -> dict:
        """阅读意图 + 文档 → 需求摘要。

        documents: [{filename, content}] — content 是已解析的纯文本。
        """
        doc_text = "\n\n".join(
            f"--- {d['filename']} ---\n{d['content'][:3000]}" for d in documents if d.get("content")
        )
        if not doc_text:
            doc_text = "（用户未上传文档）"

        prompt = _UNDERSTAND_PROMPT.format(intent=intent, documents=doc_text)
        raw = self.llm.chat([{"role": "user", "content": prompt}])
        data = _extract_json(raw)

        return self._build_understand_result(data, intent, documents)

    # ===== 阶段 B：默认策略（仅保留全量测试用例设计） =====

    def propose_strategies(
        self, context: dict, document_ids: list[int] | None = None
    ) -> list[dict]:
        """直接返回唯一默认策略「全量测试用例设计」，不再生成多策略供用户选择。"""
        if not context.get("is_actionable", True):
            return []
        return [self._default_strategy(context, document_ids=document_ids)]

    def _default_strategy(
        self, context: dict | None = None, document_ids: list[int] | None = None
    ) -> dict:
        """默认唯一策略：全量测试用例设计（两阶段第一阶段：提取全量测试点）。"""
        ctx = context or {}
        query = ctx.get("summary") or ""
        if not query and ctx.get("scope"):
            query = "、".join(ctx["scope"])
        effective_doc_ids = document_ids if document_ids else ctx.get("document_ids")
        plan = self._validate_plan(
            [
                {
                    "skill": "extract_test_points",
                    "desc": "提取全量需求测试点",
                    "params": {"query": query},
                }
            ],
            document_ids=effective_doc_ids,
        )
        return {
            "id": "full",
            "label": "全量测试用例设计",
            "description": "全面分析需求与文档上下文，涵盖功能、接口与异常边界测试点，确认范围后批量生成用例",
            "plan": plan,
        }

    def _validate_plan(self, plan: list, document_ids: list[int] | None = None) -> list[dict]:
        """校验 plan 步骤的 skill id 有效性。保留 skill/desc/params/loop 字段。

        document_ids 非 None 时，注入到文档敏感型 skill（extract_test_points /
        write_cases_batch / write_case）的 params，供 RAG 检索限定文档范围。
        """
        _DOC_SENSITIVE_SKILLS = {
            "extract_test_points",
            "write_cases_batch",
            "write_functional_case",
            "write_api_case",
            "write_ui_case_from_image",
            "generate_data_driven_api_case",
        }
        valid = []
        for step in plan:
            if not isinstance(step, dict):
                continue
            skill_id = step.get("skill", "")
            if skill_id not in SKILLS:
                continue
            params = dict(step.get("params", {}))
            # 注入 document_ids：LLM 可能生成空 []，始终用真实值覆盖
            if skill_id in _DOC_SENSITIVE_SKILLS and document_ids:
                params["document_ids"] = document_ids
            entry = {
                "skill": skill_id,
                "desc": step.get("desc", SKILLS[skill_id].name),
                "params": params,
            }
            # 执行闭环：保留 loop 配置（仅执行类 skill 有意义）
            if isinstance(step.get("loop"), dict):
                entry["loop"] = step["loop"]
            valid.append(entry)
        return valid

    # ===== 流式版本（SSE 推送思考过程 + 结果）=====

    def understand_stream(
        self, intent: str, documents: list[dict], thinking_level: str = "off"
    ) -> Iterator[tuple[str, object]]:
        """流式理解：yield (kind, data)。

        kind="thinking" ← reasoning token（思考过程，实时推送给前端展示）。
        kind="content"  ← 正常输出 token（中间 JSON，累积不展示）。
        kind="result"   ← 解析完成的 {summary, scope}（最后一条）。
        kind="error"    ← 异常 message。

        thinking_level != "off" 时用 stream_chat_raw（带 reasoning），否则用 stream_chat（只 content）。
        """
        doc_text = "\n\n".join(
            f"--- {d['filename']} ---\n{d['content'][:3000]}" for d in documents if d.get("content")
        )
        if not doc_text:
            doc_text = "（用户未上传文档）"

        prompt = _UNDERSTAND_PROMPT.format(intent=intent, documents=doc_text)
        try:
            if thinking_level and thinking_level != "off":
                raw_iter = self.llm.stream_chat_raw(
                    [{"role": "user", "content": prompt}], thinking_level=thinking_level
                )
            else:
                raw_iter = (
                    ("content", tok)
                    for tok in self.llm.stream_chat([{"role": "user", "content": prompt}])
                )
            full = []
            for kind, text in raw_iter:
                if kind == "reasoning":
                    yield ("thinking", text)
                else:
                    full.append(text)
            raw = "".join(full)
            if not raw.strip():
                yield ("error", "模型返回空回复，请重试")
                return
            data = _extract_json(raw)
            result = self._build_understand_result(data, intent, documents)
            yield ("result", result)

        except Exception as e:
            yield ("error", str(e))

    def propose_strategies_stream(
        self, context: dict, thinking_level: str = "off", document_ids: list[int] | None = None
    ) -> Iterator[tuple[str, object]]:
        """流式策略生成：直接产出唯一默认策略「全量测试用例设计」。"""
        if not context.get("is_actionable", True):
            yield ("result", [])
            return
        yield ("result", [self._default_strategy(context, document_ids=document_ids)])

    # ===== 兼容旧流程 =====

    def generate_plan(self, intent: str) -> list[dict]:
        """旧流程兼容：意图 → plan（无文档理解/策略选择）。"""
        prompt = _PLAN_PROMPT.format(catalog=get_skill_catalog(), intent=intent)
        raw = self.llm.chat([{"role": "user", "content": prompt}])
        data = _extract_json(raw)

        if not data or not isinstance(data, list):
            return [
                {
                    "skill": "rag_search",
                    "desc": f"检索知识库中与「{intent}」相关的内容",
                    "params": {"query": intent},
                }
            ]

        valid = self._validate_plan(data)
        return (
            valid
            if valid
            else [
                {
                    "skill": "rag_search",
                    "desc": f"检索知识库中与「{intent}」相关的内容",
                    "params": {"query": intent},
                }
            ]
        )
