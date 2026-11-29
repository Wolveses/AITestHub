# -*- coding: utf-8 -*-
"""生成器（Phase B）：为单个可测点生成一条用例（spec D §3.5.2）。

检索相关片段 → LLM 结构化生成 → 解析校验 → 返回 TestCase(status=draft)。
"""

from __future__ import annotations

import logging
import math
import re
from typing import TYPE_CHECKING

from insight_aitest.modules.testcase.generator.analyzer import _extract_json
from insight_aitest.modules.testcase.generator.prompts import (
    build_generate_batch_prompt,
    build_generate_prompt,
)
from insight_aitest.modules.testcase.generator.schemas import validate_content

logger = logging.getLogger("insight_aitest.testcase.generator")

_GENERIC_TOPIC_WORDS = frozenset(
    {
        "验证",
        "检查",
        "测试",
        "功能",
        "异常",
        "边界",
        "正常",
        "支持",
        "确认",
        "确保",
        "输入",
        "页面",
        "显示",
        "设置",
        "配置",
        "参数",
        "操作",
        "场景",
        "行为",
        "提示",
        "结果",
        "有效",
        "无效",
        "非法",
        "合法",
        "校验",
        "拦截",
        "处理",
        "流程",
        "默认",
        "状态",
    }
)


def _extract_topic_tokens(summary: str) -> tuple[str, set[str]]:
    """从测试点摘要提取模块前缀（如有）和领域关键词集合，用于无显式 module 时的语义聚类。"""
    text = (summary or "").strip()
    prefix = ""
    m = re.match(r"^(?:【([^】]{1,12})】|([^\s:：\-—_]{2,12})\s*[:：\-—_])", text)
    if m:
        prefix = (m.group(1) or m.group(2) or "").strip()

    tokens: set[str] = set()
    for word in re.findall(r"[a-zA-Z][a-zA-Z0-9_]{1,}", text.lower()):
        tokens.add(word)
    for seg in re.findall(r"[\u4e00-\u9fff]{2,}", text):
        if len(seg) <= 4 and seg not in _GENERIC_TOPIC_WORDS:
            tokens.add(seg)
        for span in (2, 3, 4):
            if len(seg) >= span:
                for i in range(len(seg) - span + 1):
                    gram = seg[i : i + span]
                    if gram not in _GENERIC_TOPIC_WORDS:
                        tokens.add(gram)
    if prefix and prefix not in _GENERIC_TOPIC_WORDS:
        tokens.add(prefix.lower())
    return prefix, tokens


def _split_evenly(items: list["TestPoint"], batch_size: int) -> list[list["TestPoint"]]:
    """将大组按 batch_size 均分，避免出现 4+4+1 的碎尾。"""
    n = len(items)
    num_groups = math.ceil(n / batch_size)
    q, r = divmod(n, num_groups)
    batches: list[list["TestPoint"]] = []
    idx = 0
    for g in range(num_groups):
        size = q + (1 if g < r else 0)
        batches.append(items[idx : idx + size])
        idx += size
    return batches


def group_test_points(
    points: list["TestPoint"],
    batch_size: int = 4,
    max_batch_size: int = 5,
) -> list[list["TestPoint"]]:
    """按「同类型隔离 → 模块/语义聚簇 → 均分拆大组 & 合并碎尾」策略划分小批量组。"""
    if not points:
        return []
    batch_size = max(1, batch_size)
    max_batch_size = max(batch_size, max_batch_size)

    # 1. 按 suggested_type 硬分桶（不同用例类型 JSON Schema 不同，不可混批）
    by_type: dict[str, list["TestPoint"]] = {}
    type_order: list[str] = []
    for pt in points:
        t_key = getattr(pt.suggested_type, "value", str(pt.suggested_type))
        if t_key not in by_type:
            type_order.append(t_key)
            by_type[t_key] = []
        by_type[t_key].append(pt)

    final_batches: list[list["TestPoint"]] = []
    for t_key in type_order:
        type_points = by_type[t_key]
        # 2. 桶内按 module 或摘要主题聚类
        explicit_clusters: dict[str, list["TestPoint"]] = {}
        cluster_order: list[str] = []
        # 无显式 module 的动态语义簇：[cluster_key, [points], token_counter_dict]
        semantic_clusters: list[tuple[str, list["TestPoint"], set[str]]] = []

        for pt in type_points:
            mod = (getattr(pt, "module", "") or "").strip()
            if mod:
                key = f"mod:{mod}"
                if key not in explicit_clusters:
                    explicit_clusters[key] = []
                    cluster_order.append(key)
                explicit_clusters[key].append(pt)
                continue

            prefix, tokens = _extract_topic_tokens(pt.summary)
            if prefix:
                key = f"pre:{prefix}"
                if key not in explicit_clusters:
                    explicit_clusters[key] = []
                    cluster_order.append(key)
                explicit_clusters[key].append(pt)
                continue

            # 尝试归并到关键词重叠度最高的语义簇
            best_idx = -1
            best_overlap = 0
            for idx, (_, c_pts, c_tokens) in enumerate(semantic_clusters):
                overlap = len(tokens & c_tokens)
                if overlap > best_overlap:
                    best_overlap = overlap
                    best_idx = idx
            if best_idx >= 0 and best_overlap >= 2:
                _, c_pts, _ = semantic_clusters[best_idx]
                c_pts.append(pt)
            else:
                sem_key = f"sem:{len(semantic_clusters)}"
                semantic_clusters.append((sem_key, [pt], set(tokens)))
                explicit_clusters[sem_key] = semantic_clusters[-1][1]
                cluster_order.append(sem_key)

        # 3. 均分大簇，将仅 1 条的孤立小簇合并到缓冲区统一凑批
        orphan_buffer: list["TestPoint"] = []
        for key in cluster_order:
            cluster = explicit_clusters[key]
            if len(cluster) == 1:
                orphan_buffer.extend(cluster)
            elif len(cluster) <= max_batch_size:
                final_batches.append(cluster)
            else:
                final_batches.extend(_split_evenly(cluster, batch_size))

        if orphan_buffer:
            if len(orphan_buffer) <= max_batch_size:
                final_batches.append(orphan_buffer)
            else:
                final_batches.extend(_split_evenly(orphan_buffer, batch_size))

    return final_batches

if TYPE_CHECKING:
    from insight_aitest.platform.services.llm.config import LLMConfig
    from insight_aitest.platform.services.llm.client import LLMClient
    from insight_aitest.platform.services.kb.retriever import Retriever
    from insight_aitest.modules.testcase.generator.analyzer import TestPoint
    from insight_aitest.modules.testcase.persistence.models import TestCase


class Generator:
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

    def _build_failed_case(self, point: "TestPoint", case_type, design) -> "TestCase":
        from insight_aitest.modules.testcase.persistence.models import CaseStatus, TestCase

        return TestCase(
            title=point.summary,
            type=case_type,
            test_design=design,
            status=CaseStatus.DRAFT,
            source="ai:failed",
            content={},
        )

    def _build_case_from_dict(
        self,
        point: "TestPoint",
        case_type,
        design,
        data: dict,
    ) -> "TestCase":
        from insight_aitest.modules.testcase.persistence.models import (
            CasePriority,
            CaseStatus,
            TestCase,
        )

        content = data.get("content", {})
        if not isinstance(content, dict):
            content = {}
        # schema 校验：content 不符结构时标记 source（仍保留 content 供用户手动修，不谎称成功）
        is_valid = validate_content(case_type.value, content)
        # 防御：description 空串回退到 point.summary，preconditions 空串回退到"无"
        description = data.get("description", "")
        if not description or not str(description).strip():
            description = point.summary
        preconditions = data.get("preconditions", "")
        if not preconditions or not str(preconditions).strip():
            preconditions = "无"
        title = data.get("title") or point.summary
        if not str(title).strip():
            title = point.summary
        return TestCase(
            title=str(title),
            type=case_type,
            description=str(description),
            priority=CasePriority.P2,
            status=CaseStatus.DRAFT,
            test_design=design,
            preconditions=str(preconditions),
            content=content,
            source=f"ai:{self.config.chat_model}" if is_valid else "ai:invalid",
        )

    def generate(
        self,
        point: "TestPoint",
        document_ids: list[int] | None = None,
        override_type: str | None = None,
        override_design: str | None = None,
        project_id: int | None = None,
        documents_text: str = "",
        exclude_document_ids: list[int] | None = None,
    ) -> "TestCase":
        """为单个可测点生成一条用例。

        project_id 非 None 时按项目隔离 RAG 检索（KB 升级，杜绝跨项目污染）。
        documents_text: 当前上传文档的全文（避免仅靠检索分块丢失全局上下文）。
        exclude_document_ids: 检索时排除的文档 ID（例如上传文档本身已有全文注入，检索中排除以仅引用其他知识库）。
        """
        from insight_aitest.modules.testcase.persistence.models import CaseType, TestType
        from insight_aitest.platform.services.llm.tracing import trace_context

        case_type = CaseType(override_type) if override_type else point.suggested_type
        design = TestType(override_design) if override_design else point.suggested_design

        with trace_context(
            name="testcase.generate",
            tags=["module:testcase", "phase:generate"],
            metadata={"project_id": project_id, "point_id": getattr(point, "id", "")},
        ):
            scored = self._retrieve(
                point.summary,
                document_ids,
                project_id=project_id,
                exclude_document_ids=exclude_document_ids,
            )
            chunks = [(s.document.filename, s.chunk.text) for s in scored]
            prompt = build_generate_prompt(
                case_type.value, design.value, point.summary, chunks, documents_text=documents_text
            )
            raw = self.llm.chat([{"role": "user", "content": prompt}])
        data = _extract_json(raw)

        if not data or not isinstance(data, dict):
            return self._build_failed_case(point, case_type, design)

        return self._build_case_from_dict(point, case_type, design, data)

    def generate_batch(
        self,
        points: list["TestPoint"],
        document_ids: list[int] | None = None,
        project_id: int | None = None,
        documents_text: str = "",
        exclude_document_ids: list[int] | None = None,
    ) -> list[tuple["TestPoint", "TestCase"]]:
        """小批量生成：对同类型的一组测试点共用 1 次 RAG 检索和 1 次 LLM 请求，缺失或不合格点单条兜底。"""
        from insight_aitest.platform.services.llm.tracing import trace_context

        if not points:
            return []
        if len(points) == 1:
            pt = points[0]
            return [
                (
                    pt,
                    self.generate(
                        pt,
                        document_ids=document_ids,
                        project_id=project_id,
                        documents_text=documents_text,
                        exclude_document_ids=exclude_document_ids,
                    ),
                )
            ]

        case_type = points[0].suggested_type
        batch_keys: list[str] = []
        seen_keys: set[str] = set()
        for idx, pt in enumerate(points):
            base_key = str(getattr(pt, "id", "") or f"tp-{idx + 1}").strip()
            key = base_key if base_key not in seen_keys else f"{base_key}-{idx + 1}"
            seen_keys.add(key)
            batch_keys.append(key)

        batch_specs = [
            (key, pt.suggested_design.value, pt.summary) for key, pt in zip(batch_keys, points)
        ]
        batch_query = "；".join(pt.summary for pt in points if pt.summary)[:400]

        raw_items: list | dict | None = None
        batch_error: Exception | None = None
        with trace_context(
            name="testcase.generate_batch",
            tags=["module:testcase", "phase:generate_batch"],
            metadata={"project_id": project_id, "batch_size": len(points)},
        ):
            scored = self._retrieve(
                batch_query,
                document_ids,
                project_id=project_id,
                exclude_document_ids=exclude_document_ids,
            )
            chunks = [(s.document.filename, s.chunk.text) for s in scored]
            prompt = build_generate_batch_prompt(
                case_type.value,
                batch_specs,
                chunks,
                documents_text=documents_text,
            )
            try:
                raw = self.llm.chat([{"role": "user", "content": prompt}])
                raw_items = _extract_json(raw)
            except Exception as e:
                batch_error = e
                logger.warning(f"小批量生成请求失败，将逐条兜底重试 ({len(points)} 条): {e}")

        matched: dict[int, dict] = {}
        if isinstance(raw_items, list):
            dict_items = [item for item in raw_items if isinstance(item, dict)]
            key_to_idx = {k: i for i, k in enumerate(batch_keys)}
            unmatched_items: list[dict] = []
            for item in dict_items:
                pid = str(item.get("point_id") or "").strip()
                if pid in key_to_idx and key_to_idx[pid] not in matched:
                    matched[key_to_idx[pid]] = item
                else:
                    unmatched_items.append(item)
            missing_indices = [i for i in range(len(points)) if i not in matched]
            if unmatched_items and len(unmatched_items) == len(missing_indices):
                for idx, item in zip(missing_indices, unmatched_items):
                    matched[idx] = item
        elif batch_error is None:
            logger.warning(f"小批量生成返回非 JSON 数组，将逐条兜底 ({len(points)} 条)")

        results: list[tuple["TestPoint", "TestCase"]] = []
        any_succeeded = False
        first_fallback_err: Exception | None = None
        for idx, pt in enumerate(points):
            item = matched.get(idx)
            if item is not None:
                case = self._build_case_from_dict(pt, pt.suggested_type, pt.suggested_design, item)
                if case.source != "ai:invalid":
                    results.append((pt, case))
                    any_succeeded = True
                    continue
                logger.warning(f"小批量生成条目标注为 ai:invalid，单条重生成兜底: {pt.summary[:30]}")

            # 缺失或校验不通过的条目：仅对这一条回退单条生成
            try:
                fallback_case = self.generate(
                    pt,
                    document_ids=document_ids,
                    project_id=project_id,
                    documents_text=documents_text,
                    exclude_document_ids=exclude_document_ids,
                )
                results.append((pt, fallback_case))
                any_succeeded = True
            except Exception as e:
                if first_fallback_err is None:
                    first_fallback_err = e
                logger.warning(f"单条兜底生成失败 ({pt.summary[:30]}): {e}")
                results.append((pt, self._build_failed_case(pt, pt.suggested_type, pt.suggested_design)))

        if not any_succeeded and (batch_error is not None or first_fallback_err is not None):
            raise batch_error or first_fallback_err  # type: ignore[misc]

        return results

    def generate_from_image(
        self,
        images: list[tuple[str, str]],
        base_url: str,
        point_summary: str = "",
    ) -> "TestCase":
        """从截图生成一条 UI 用例（与 generate 平行，不走 RAG 检索）。

        images: [(base64, mime), ...] 截图列表，按顺序表示操作流程。
        base_url: 目标 URL（强制覆盖 LLM 输出，防编造）。
        """
        from insight_aitest.modules.testcase.generator.prompts import (
            build_generate_from_image_prompt,
        )
        from insight_aitest.modules.testcase.persistence.models import (
            CasePriority,
            CaseStatus,
            CaseType,
            TestCase,
            TestType,
        )

        prompt = build_generate_from_image_prompt(base_url, point_summary)
        raw = self.llm.chat_with_images(prompt, images)
        data = _extract_json(raw)

        if not data or not isinstance(data, dict):
            return TestCase(
                title=f"截图用例 ({base_url})",
                type=CaseType.UI,
                test_design=TestType.POSITIVE,
                status=CaseStatus.DRAFT,
                source="ai:failed",
                content={},
            )

        content = data.get("content", {})
        if not isinstance(content, dict):
            content = {}
        # 强制覆盖 base_url（防 LLM 漏填/改写/编造）
        content["base_url"] = base_url

        is_valid = validate_content("ui", content)
        return TestCase(
            title=data.get("title", f"截图用例 ({base_url})"),
            type=CaseType.UI,
            description=data.get("description", ""),
            priority=CasePriority.P2,
            status=CaseStatus.DRAFT,
            test_design=TestType.POSITIVE,
            preconditions=data.get("preconditions", ""),
            content=content,
            source="ai:vision" if is_valid else "ai:invalid",
        )
