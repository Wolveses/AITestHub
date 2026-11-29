# -*- coding: utf-8 -*-
"""分析器（Phase A）：检索 → LLM 分析 → 可测点清单（spec D §3.5.1）。"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from insight_aitest.modules.testcase.generator.prompts import (
    build_analyze_prompt,
    build_supplement_analyze_prompt,
)

if TYPE_CHECKING:
    from insight_aitest.platform.services.llm.config import LLMConfig
    from insight_aitest.platform.services.llm.client import LLMClient
    from insight_aitest.platform.services.kb.retriever import Retriever
    from insight_aitest.modules.testcase.persistence.models import CaseType, TestType


@dataclass
class TestPoint:
    __test__ = False  # 避免 pytest 误收集
    id: str
    summary: str
    suggested_type: "CaseType"
    suggested_design: "TestType"
    rationale: str
    chunk_refs: list[int] = field(default_factory=list)
    module: str = ""


def _extract_json(text: str) -> list | dict | None:
    """容错解析 LLM 输出为 JSON。

    1. 先找 ```json ... ``` 代码块
    2. 退化为找首个 [ 或 { 到末个 ] 或 } 的子串
    3. 全失败返回 None
    """
    m = re.search(r"```(?:json)?\s*(.+?)\s*```", text, re.DOTALL)
    candidate = m.group(1) if m else text
    try:
        return json.loads(candidate)
    except Exception:
        pass
    for open_ch, close_ch in (("[", "]"), ("{", "}")):
        start = candidate.find(open_ch)
        end = candidate.rfind(close_ch)
        if start != -1 and end != -1 and end > start:
            try:
                return json.loads(candidate[start : end + 1])
            except Exception:
                continue
    return None


class Analyzer:
    def __init__(self, retriever: "Retriever", llm: "LLMClient", config: "LLMConfig") -> None:
        self.retriever = retriever
        self.llm = llm
        self.config = config

    def _retrieve(
        self,
        query: str,
        document_ids,
        project_id: int | None = None,
        exclude_document_ids: list[int] | None = None,
    ):
        try:
            return self.retriever.retrieve(
                query,
                document_ids=document_ids,
                project_id=project_id,
                exclude_document_ids=exclude_document_ids,
            )
        except Exception:
            return []

    def _normalize_suggested_type(self, raw_type: object) -> "CaseType":
        """归并测试点类型：UI/接口类型统一归入功能用例（functional）。"""
        from insight_aitest.modules.testcase.persistence.models import CaseType

        normalized = str(raw_type).strip().lower() if raw_type is not None else "functional"
        if normalized in ("ui", "api"):
            normalized = "functional"
        return CaseType(normalized)

    def _parse_points(self, raw: str, id_prefix: str = "tp") -> list[TestPoint]:
        """解析 LLM 返回的 JSON 数组为 TestPoint 列表。"""
        from insight_aitest.modules.testcase.persistence.models import TestType

        data = _extract_json(raw)
        if not data or not isinstance(data, list):
            return []
        points = []
        for d in data:
            if not isinstance(d, dict) or "summary" not in d:
                continue
            try:
                points.append(
                    TestPoint(
                        id=d.get("id", f"{id_prefix}-{len(points) + 1}"),
                        summary=d["summary"],
                        suggested_type=self._normalize_suggested_type(
                            d.get("suggested_type", "functional")
                        ),
                        suggested_design=TestType(d.get("suggested_design", "positive")),
                        rationale=d.get("rationale", ""),
                        chunk_refs=d.get("chunk_refs", []),
                        module=str(d.get("module") or "").strip(),
                    )
                )
            except (ValueError, KeyError):
                continue
        return points

    def analyze(
        self,
        query: str,
        document_ids: list[int] | None = None,
        project_id: int | None = None,
        documents_text: str = "",
        exclude_document_ids: list[int] | None = None,
    ) -> list[TestPoint]:
        """检索 → LLM 分析 → 可测点清单。

        project_id 非 None 时按项目隔离 RAG 检索（KB 升级，杜绝跨项目污染）。
        documents_text: 当前上传文档的全文（避免仅靠检索分块丢失全局上下文）。
        exclude_document_ids: 检索时排除的文档 ID（例如上传文档本身已有全文注入，检索中排除以仅引用其他知识库）。
        """
        from insight_aitest.platform.services.llm.tracing import trace_context

        with trace_context(
            name="testcase.analyze",
            tags=["module:testcase", "phase:analyze"],
            metadata={"project_id": project_id},
        ):
            scored = self._retrieve(
                query,
                document_ids,
                project_id=project_id,
                exclude_document_ids=exclude_document_ids,
            )
            chunks = [(s.document.filename, s.chunk.text) for s in scored]
            prompt = build_analyze_prompt(query, chunks, documents_text=documents_text)
            raw = self.llm.chat([{"role": "user", "content": prompt}])
        return self._parse_points(raw)

    def analyze_supplement(
        self,
        supplement_text: str,
        existing_points: list[dict],
        document_ids: list[int] | None = None,
        project_id: int | None = None,
        documents_text: str = "",
        exclude_document_ids: list[int] | None = None,
        use_kb: bool = True,
    ) -> list[TestPoint]:
        """在已有测试点基础上，针对用户补充说明进行增量分析并返回新增测试点。"""
        from insight_aitest.platform.services.llm.tracing import trace_context

        with trace_context(
            name="testcase.analyze_supplement",
            tags=["module:testcase", "phase:analyze_supplement"],
            metadata={"project_id": project_id},
        ):
            scored = (
                self._retrieve(
                    supplement_text,
                    document_ids,
                    project_id=project_id,
                    exclude_document_ids=exclude_document_ids,
                )
                if use_kb
                else []
            )
            chunks = [(s.document.filename, s.chunk.text) for s in scored]
            prompt = build_supplement_analyze_prompt(
                supplement_text,
                existing_points,
                chunks,
                documents_text=documents_text,
            )
            raw = self.llm.chat([{"role": "user", "content": prompt}])

        parsed = self._parse_points(raw, id_prefix="tp-add")
        existing_summaries = {
            (p.get("summary") or p.get("description") or "").strip().lower()
            for p in existing_points
            if isinstance(p, dict)
        }
        existing_ids = {
            str(p.get("id")) for p in existing_points if isinstance(p, dict) and p.get("id") is not None
        }

        deduped: list[TestPoint] = []
        seq = 1
        for pt in parsed:
            norm_summary = pt.summary.strip().lower()
            if not norm_summary or norm_summary in existing_summaries:
                continue
            existing_summaries.add(norm_summary)
            pid = str(pt.id) if pt.id else ""
            while not pid or pid in existing_ids:
                pid = f"tp-add-{seq}"
                seq += 1
            pt.id = pid
            existing_ids.add(pid)
            deduped.append(pt)
        return deduped
