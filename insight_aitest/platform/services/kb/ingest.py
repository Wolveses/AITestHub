# -*- coding: utf-8 -*-
"""文档处理流水线（平台共享服务）：parse → chunk → embed。

状态机：pending → parsing → chunking → embedding → ready
失败分支：parse_failed / embed_failed / embed_partial
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import TYPE_CHECKING

from insight_aitest.platform.services.kb.chunker import (
    ChunkConfig,
    Chunker,
    SemanticChunker,
    TableChunker,
)
from insight_aitest.platform.services.kb.loader import get_loader
from insight_aitest.platform.services.kb.loader.base import (
    DocumentLoadError,
    UnsupportedFormatError,
)
from insight_aitest.platform.services.kb.models import Chunk, DocumentStatus, EmbedStatus

logger = logging.getLogger(__name__)

if TYPE_CHECKING:
    from insight_aitest.platform.services.llm.config import LLMConfig
    from insight_aitest.platform.services.kb.vector_store import VectorStore
    from insight_aitest.platform.services.llm.client import LLMClient
    from insight_aitest.platform.services.kb.database import KBDatabase
    from insight_aitest.platform.services.kb.models import ParsedDocument


def _make_chunker(
    config: "LLMConfig",
    llm: "LLMClient",
    parsed: "ParsedDocument" | None = None,
) -> Chunker | SemanticChunker | TableChunker:
    """根据文档类型与 config.chunk_strategy 选择分块器。

    表格类文档（xlsx/xls/csv 或 meta['type'] == 'table'）优先使用专用的 TableChunker，
    保证按整行切割与行级重叠，避免单行被截断破坏。
    """
    if parsed and (
        parsed.meta.get("type") == "table" or parsed.meta.get("format") in ("xlsx", "xls", "csv")
    ):
        return TableChunker(
            ChunkConfig(chunk_size=config.chunk_size, chunk_overlap=config.chunk_overlap)
        )

    if (
        getattr(config, "chunk_strategy", "recursive") == "semantic"
        and getattr(config, "vector_enabled", False)
        and llm is not None
    ):
        return SemanticChunker(
            ChunkConfig(
                chunk_size=config.chunk_size,
                chunk_overlap=config.chunk_overlap,
                strategy="semantic",
                semantic_breakpoint=getattr(config, "semantic_breakpoint", 2.58),
                embed_batch_size=getattr(config, "embed_batch_size", 64),
            ),
            llm=llm,
        )
    if getattr(config, "chunk_strategy", "recursive") == "semantic":
        logger.warning(
            "请求语义分块但 embedding 不可用（vector_enabled=False 或 llm 缺失），回退递归字符分块"
        )
    return Chunker(ChunkConfig(chunk_size=config.chunk_size, chunk_overlap=config.chunk_overlap))


def process_document(
    document_id: int,
    db: "KBDatabase",
    vector_store: "VectorStore",
    llm: "LLMClient",
    config: "LLMConfig",
) -> None:
    """处理单个文档的全链路。在后台线程中运行。异常被捕获并写入文档状态。"""
    doc = db.get_document(document_id)
    if doc is None:
        return

    # 1. 解析
    db.update_document_status(document_id, DocumentStatus.PARSING)
    try:
        loader = get_loader(doc.filename)
        parsed = loader.load(Path(doc.storage_path))
    except (UnsupportedFormatError, DocumentLoadError) as e:
        db.update_document_status(document_id, DocumentStatus.PARSE_FAILED, error_message=str(e))
        return
    except Exception as e:
        db.update_document_status(
            document_id, DocumentStatus.PARSE_FAILED, error_message=f"解析异常: {e}"
        )
        return

    # 2. 分块
    db.update_document_status(document_id, DocumentStatus.CHUNKING, char_count=len(parsed.content))
    chunker = _make_chunker(config, llm, parsed=parsed)
    raw_chunks = chunker.split(parsed)
    if len(raw_chunks) > config.max_chunks_per_doc:
        db.update_document_status(
            document_id,
            DocumentStatus.PARSE_FAILED,
            error_message=f"分块数 {len(raw_chunks)} 超过上限 {config.max_chunks_per_doc}，请切分文档。",
        )
        return
    # 写入 chunks 表
    for c in raw_chunks:
        c.document_id = document_id
    db.insert_chunks(document_id, raw_chunks)
    db.update_document_status(document_id, DocumentStatus.EMBEDDING, chunk_count=len(raw_chunks))

    # 3. 向量化（VectorStore 内部从 DB 读 chunks 拿 id）
    #    向量检索关闭时跳过向量化：状态置 NOT_VECTORIZED（可重新向量化入口触发）
    if not getattr(config, "vector_enabled", False):
        db.update_document_status(document_id, DocumentStatus.NOT_VECTORIZED)
        return

    try:
        vector_store.upsert_chunks(document_id, raw_chunks)
    except Exception as e:
        db.update_document_status(
            document_id, DocumentStatus.EMBED_FAILED, error_message=f"向量化失败: {e}"
        )
        return

    # 4. 判定终态
    _finalize_embed_status(document_id, db)


def _finalize_embed_status(document_id: int, db: "KBDatabase") -> None:
    """根据各 chunk 的向量化结果写入文档终态（ready / embed_failed / embed_partial）。"""
    db_chunks = db.get_chunks_by_document(document_id)
    ok = sum(1 for c in db_chunks if c.embed_status == EmbedStatus.OK)
    failed = sum(1 for c in db_chunks if c.embed_status == EmbedStatus.FAILED)
    if failed == 0:
        db.update_document_status(document_id, DocumentStatus.READY)
    elif ok == 0:
        db.update_document_status(
            document_id, DocumentStatus.EMBED_FAILED, error_message=f"全部 {failed} 块向量化失败"
        )
    else:
        db.update_document_status(
            document_id, DocumentStatus.EMBED_PARTIAL, error_message=f"{ok} 块成功，{failed} 块失败"
        )


def process_text(
    document_id: int,
    texts: list[str],
    db: "KBDatabase",
    vector_store: "VectorStore",
    llm: "LLMClient",
    config: "LLMConfig",
) -> None:
    """给定分块文本直接入库并向量化（跳过 loader/chunker）。

    外部结构化条目（如 TAPD 缺陷：一条缺陷一块）使用——分块语义由调用方掌控，
    避免通用 chunker 把一条缺陷切碎或多条合并。重复调用会先清空旧 chunk 与向量，
    保证幂等（同步覆盖场景）。
    """
    doc = db.get_document(document_id)
    if doc is None:
        return

    texts = [t for t in texts if t and t.strip()]
    if not texts:
        db.update_document_status(
            document_id, DocumentStatus.PARSE_FAILED, error_message="没有可入库的文本内容"
        )
        return
    if len(texts) > config.max_chunks_per_doc:
        db.update_document_status(
            document_id,
            DocumentStatus.PARSE_FAILED,
            error_message=f"分块数 {len(texts)} 超过上限 {config.max_chunks_per_doc}，请拆分条目。",
        )
        return

    db.update_document_status(
        document_id, DocumentStatus.CHUNKING, char_count=sum(len(t) for t in texts)
    )

    # 幂等清理：先清向量（需读旧 chunk id），再删 chunk 行（FTS 由删除触发器同步清理）
    vector_store.delete_document(document_id)
    db.delete_chunks(document_id)

    chunks: list[Chunk] = []
    offset = 0
    for i, text in enumerate(texts):
        chunks.append(
            Chunk(
                document_id=document_id,
                chunk_index=i,
                text=text,
                char_start=offset,
                char_end=offset + len(text),
            )
        )
        offset += len(text)
    db.insert_chunks(document_id, chunks)
    db.update_document_status(document_id, DocumentStatus.EMBEDDING, chunk_count=len(chunks))

    if not getattr(config, "vector_enabled", False):
        db.update_document_status(document_id, DocumentStatus.NOT_VECTORIZED)
        return

    try:
        vector_store.upsert_chunks(document_id, chunks)
    except Exception as e:
        db.update_document_status(
            document_id, DocumentStatus.EMBED_FAILED, error_message=f"向量化失败: {e}"
        )
        return

    _finalize_embed_status(document_id, db)
