import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Upload, Folder, ChevronRight, ChevronDown, Home, UploadCloud, RefreshCw, Globe, X, Zap } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useKnowledgeStore, isNonTerminal, type Document, type FolderNode } from '../store/knowledgeStore';
import { useProjectStore } from '../../../shared/store/projectStore';
import { useConfirmStore } from '../../../shared/store/confirmStore';
import { useConfigStore } from '../../ai/store/configStore';
import { DocumentRow } from './DocumentRow';
import { DocumentViewer } from './DocumentViewer';
import { ChunksViewer } from './ChunksViewer';
import { DocumentMetaEditor } from './DocumentMetaEditor';
import { FolderTree } from './FolderTree';
import { MoveDocModal } from './MoveDocModal';
import { TagFilter } from './TagFilter';
import { EmptyState } from '../../../shared/components/EmptyState';

// 分页条组件（无 UI 库，内联实现）
function PaginationBar({
  page, pageSize, total, onChange,
}: {
  page: number; pageSize: number; total: number;
  onChange: (page: number, pageSize: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const p = Math.min(Math.max(1, page), totalPages);
  const pages: (number | '...')[] = [];
  if (totalPages <= 7) {
    for (let i = 1; i <= totalPages; i++) pages.push(i);
  } else {
    pages.push(1);
    if (p > 4) pages.push('...');
    const start = Math.max(2, p - 2);
    const end = Math.min(totalPages - 1, p + 2);
    for (let i = start; i <= end; i++) pages.push(i);
    if (p < totalPages - 3) pages.push('...');
    pages.push(totalPages);
  }

  const btn = (disabled: boolean) => ({
    padding: '2px 8px',
    fontSize: 12,
    border: '1px solid var(--bg-elevated)',
    borderRadius: 4,
    background: disabled ? 'var(--bg-secondary, #f8fafc)' : 'var(--bg-card)',
    color: disabled ? 'var(--text-secondary)' : 'var(--text-primary)',
    cursor: disabled ? 'not-allowed' : 'pointer',
  });

  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '10px 4px', marginTop: 8,
      fontSize: 12, color: 'var(--text-muted)',
    }}>
      <span>共 {total} 条，第 {p}/{totalPages} 页</span>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        <button style={btn(p === 1)} disabled={p === 1} onClick={() => onChange(1, pageSize)}>«</button>
        <button style={btn(p === 1)} disabled={p === 1} onClick={() => onChange(p - 1, pageSize)}>‹</button>
        {pages.map((x, i) =>
          x === '...' ? (
            <span key={`e${i}`} style={{ padding: '0 4px' }}>…</span>
          ) : (
            <button
              key={x}
              onClick={() => onChange(x, pageSize)}
              style={{
                padding: '2px 8px', fontSize: 12,
                border: `1px solid ${x === p ? 'var(--primary, #3b82f6)' : 'var(--bg-elevated)'}`,
                borderRadius: 4,
                background: x === p ? 'var(--primary, #3b82f6)' : 'var(--bg-card)',
                color: x === p ? 'var(--text-on-accent)' : 'var(--text-primary)',
                cursor: 'pointer',
                minWidth: 26,
              }}
            >{x}</button>
          )
        )}
        <button style={btn(p === totalPages)} disabled={p === totalPages} onClick={() => onChange(p + 1, pageSize)}>›</button>
        <button style={btn(p === totalPages)} disabled={p === totalPages} onClick={() => onChange(totalPages, pageSize)}>»</button>
        <select
          value={pageSize}
          onChange={(e) => onChange(1, Number(e.target.value))}
          style={{
            marginLeft: 8, padding: '2px 4px', fontSize: 12,
            border: '1px solid var(--bg-elevated)', borderRadius: 4,
            background: 'var(--bg-card)', color: 'var(--text-primary)',
          }}
        >
          {[10, 20, 50, 100].map((n) => (
            <option key={n} value={n}>每页 {n}</option>
          ))}
        </select>
      </div>
    </div>
  );
}

export function KnowledgeBase() {
  const { t } = useTranslation();
  const { confirm } = useConfirmStore();
  const {
    documents,
    docTotal,
    page,
    pageSize,
    folders,
    currentFolderId,
    activeTab,
    uploading,
    syncingFeishu,
    feishuModalOpen,
    setFeishuModalOpen,
    loadDocuments,
    loadFolders,
    setCurrentFolderId,
    uploadDocument,
    deleteDocument,
    stopPolling,
    setForcePoll,
    exportZipUrl,
    listFeishuSpaces,
    syncFeishuSpace,
  } = useKnowledgeStore();
  // 缺陷库、用例库使用与顶部全局选中的项目联动，知识库本地与飞书文档不受影响
  const currentProjectId = useProjectStore((s) => s.currentProjectId);
  const defectProjectId = useKnowledgeStore((s) => s.defectProjectId);
  const setDefectProjectId = useKnowledgeStore((s) => s.setDefectProjectId);
  const caseProjectId = useKnowledgeStore((s) => s.caseProjectId);
  const setCaseProjectId = useKnowledgeStore((s) => s.setCaseProjectId);
  const inputRef = useRef<HTMLInputElement>(null);
  const [searchInput, setSearchInput] = useState('');  // 输入框本地 state（防抖后同步到后端）
  const [selectedTags, setSelectedTags] = useState<Set<string>>(new Set());
  const [selectedType, setSelectedType] = useState('');
  const [previewDoc, setPreviewDoc] = useState<Document | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [metaDoc, setMetaDoc] = useState<Document | null>(null);
  const [metaOpen, setMetaOpen] = useState(false);
  const [moveDoc, setMoveDoc] = useState<Document | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);
  const [chunksDoc, setChunksDoc] = useState<Document | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [feishuSpaces, setFeishuSpaces] = useState<{ space_id: string; name: string }[]>([]);
  const [loadingSpaces, setLoadingSpaces] = useState(false);
  const [feishuError, setFeishuError] = useState('');
  const [syncSpaceIdInput, setSyncSpaceIdInput] = useState('');
  // 重新解析实时状态跟踪：单文档监听其进入终态，批量监听后端批次进度
  const [watchDocId, setWatchDocId] = useState<number | null>(null);
  // 记录监听起点：POST 刚返回时后端线程可能还没写 pending，过早读到旧终态会误判完成
  const watchStartedAtRef = useRef(0);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchKind, setBatchKind] = useState<'reparse' | 'reembed' | null>(null);
  // 重新向量化下拉：点击按钮后在 待处理 / 全量 两个选项中选择
  const [reembedMenuOpen, setReembedMenuOpen] = useState(false);
  const reembedMenuRef = useRef<HTMLDivElement>(null);
  // 后端批次状态（含其他用户触发的批次），用于置灰批量按钮
  const [serverBatchRunning, setServerBatchRunning] = useState(false);
  const batchDisabled = batchRunning || serverBatchRunning;
  const [reindexDoneTotal, setReindexDoneTotal] = useState<number | null>(null);

  useEffect(() => {
    loadFolders();
    loadDocuments();
    return () => {
      stopPolling();
      setForcePoll(false);
    };
  }, [defectProjectId, caseProjectId, activeTab]); // 缺陷库/用例库项目切换或标签切换时重新加载

  // 根据当前 currentFolderId 查找面包屑路径
  const findFolderPath = (nodes: FolderNode[], targetId: number | null): FolderNode[] => {
    if (!targetId) return [];
    for (const node of nodes) {
      if (node.id === targetId) return [node];
      if (node.children && node.children.length > 0) {
        const sub = findFolderPath(node.children, targetId);
        if (sub.length > 0) return [node, ...sub];
      }
    }
    return [];
  };

  const breadcrumbs = findFolderPath(folders, currentFolderId);

  // 递归建立 folder_id 到 完整面包屑路径 的查找映射
  const folderPathMap = React.useMemo(() => {
    const map = new Map<number, { id: number; name: string }[]>();
    const walk = (nodes: FolderNode[], parentTrail: { id: number; name: string }[] = []) => {
      for (const n of nodes) {
        const currentTrail = [...parentTrail, { id: n.id, name: n.name }];
        map.set(n.id, currentTrail);
        if (n.children && n.children.length > 0) {
          walk(n.children, currentTrail);
        }
      }
    };
    walk(folders);
    return map;
  }, [folders]);

  const onPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) {
      await uploadDocument(f);
      e.target.value = '';
    }
  };

  const onDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const onDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) await uploadDocument(f);
  };

  // 搜索 debounce（300ms）→ 调后端 search filter
  const searchTimer = useRef<number | null>(null);
  const onSearchChange = (val: string) => {
    setSearchInput(val);
    if (searchTimer.current) window.clearTimeout(searchTimer.current);
    searchTimer.current = window.setTimeout(() => {
      loadDocuments({ search: val, resetPage: true });
    }, 300);
  };

  const toggleTag = (tag: string) => {
    const next = new Set(selectedTags);
    if (next.has(tag)) next.delete(tag);
    else next.add(tag);
    setSelectedTags(next);
    loadDocuments({ tags: [...next], resetPage: true });
  };

  const onTypeChange = (type: string) => {
    setSelectedType(type);
    loadDocuments({ doc_type: type, resetPage: true });
  };

  const onClearTags = () => {
    setSelectedTags(new Set());
    loadDocuments({ tags: [], resetPage: true });
  };

  const handlePreview = (doc: Document) => {
    setPreviewDoc(doc);
    setPreviewOpen(true);
  };

  const handleEditMeta = (doc: Document) => {
    setMetaDoc(doc);
    setMetaOpen(true);
  };

  const handleShowVersions = (doc: Document) => {
    setPreviewDoc(doc);
    setPreviewOpen(true);
    // 版本面板在 DocumentViewer 内部，打开后自动可点
  };

  const handleMove = (doc: Document) => {
    setMoveDoc(doc);
    setMoveOpen(true);
  };

  const handleReindex = async (docId: number) => {
    try {
      const r = await fetch(`/api/modules/kb/documents/${docId}/reparse`, { method: 'POST' });
      if (!r.ok) {
        const err = await r.text();
        let msg = err;
        try { msg = JSON.parse(err)?.detail || err; } catch { /* 非 JSON 原文 */ }
        toast.error(msg || `重新解析失败 (HTTP ${r.status})`);
        return;
      }
      toast.success(t('kb.reparseStarted', '已触发重新解析'));
      // 立即强制轮询：POST 返回时状态可能仍是旧终态，延迟刷新会漏掉中间变化
      watchStartedAtRef.current = Date.now();
      setWatchDocId(docId);
      setForcePoll(true);
      loadDocuments();
    } catch (e: any) {
      toast.error(`重新解析失败: ${e?.message || e}`);
    }
  };

  const handleReembed = async (docId: number) => {
    try {
      const r = await fetch(`/api/modules/kb/documents/${docId}/reembed`, { method: 'POST' });
      if (!r.ok) {
        const err = await r.text();
        let msg = err;
        try { msg = JSON.parse(err)?.detail || err; } catch { /* 非 JSON 原文 */ }
        toast.error(msg || `重新向量化失败 (HTTP ${r.status})`);
        return;
      }
      toast.success(t('kb.reembedStarted', '已触发重新向量化'));
      watchStartedAtRef.current = Date.now();
      setWatchDocId(docId);
      setForcePoll(true);
      loadDocuments();
    } catch (e: any) {
      toast.error(`重新向量化失败: ${e?.message || e}`);
    }
  };

  const BATCH_ACTIONS: Record<
    string,
    { kind: 'reparse' | 'reembed'; mode: string; title: [string, string]; message: [string, string] }
  > = {
    reparse_failed: {
      kind: 'reparse',
      mode: 'parse_failed',
      title: ['kb.confirmBatchReparseFailedTitle', '批量重新解析（仅解析失败）'],
      message: [
        'kb.confirmBatchReparseFailedMsg',
        '将重新解析并向量化 {{n}} 个解析失败的文档，预计约 {{tokens}} tokens，确定？',
      ],
    },
    reembed_pending: {
      kind: 'reembed',
      mode: 'pending',
      title: ['kb.confirmBatchReembedPendingTitle', '批量重新向量化（待处理）'],
      message: [
        'kb.confirmBatchReembedPendingMsg',
        '将对 {{n}} 个未向量化/向量化失败的文档重新计算向量（不重新解析），预计约 {{tokens}} tokens，确定？',
      ],
    },
    reembed_all: {
      kind: 'reembed',
      mode: 'all',
      title: ['kb.confirmBatchReembedAllTitle', '批量重新向量化（全量）'],
      message: [
        'kb.confirmBatchReembedAllMsg',
        '将对 {{n}} 个已切块文档重新计算向量（含已就绪文档，用于修复换模型后的空壳），预计约 {{tokens}} tokens，确定？',
      ],
    },
  };

  // 批量按钮与下拉选项的通用样式
  const batchBtnStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    background: 'var(--bg-card, rgba(148,163,184,0.08))',
    color: 'var(--text-secondary)',
    border: '1px solid var(--border-color, rgba(148,163,184,0.25))',
    borderRadius: 6,
    padding: '4px 12px',
    fontSize: 12,
    fontWeight: 500,
    transition: 'all 0.15s ease',
  };
  const batchMenuItemStyle: React.CSSProperties = {
    display: 'block',
    width: '100%',
    textAlign: 'left',
    padding: '8px 10px',
    background: 'transparent',
    border: 'none',
    cursor: 'pointer',
  };

  // 批量任务：先 dry_run 获取作用域内文档数与预估 token，二次确认后启动
  const handleBatchRun = async (action: string) => {
    setReembedMenuOpen(false);
    const spec = BATCH_ACTIONS[action] ?? BATCH_ACTIONS.reparse_failed;
    // 作用域与列表筛选保持一致：知识库（本地/飞书）列表不按全局项目过滤，
    // 批量任务也不带 project_id（飞书文档 project_id 均为空，叠加后会筛空）；
    // 缺陷库/用例库按各自选中的项目过滤，来源固定为 tapd。
    const scope = {
      project_id:
        activeTab === 'defect'
          ? defectProjectId ?? undefined
          : activeTab === 'case'
            ? caseProjectId ?? undefined
            : undefined,
      source_type: activeTab === 'defect' || activeTab === 'case' ? 'tapd' : activeTab,
      folder_id: currentFolderId ?? undefined,
    };
    // 强制作用域：不允许无项目/来源/目录的全库批量
    if (scope.project_id === undefined && !scope.source_type && scope.folder_id === undefined) {
      toast.error(t('kb.batchScopeRequired', '请先选择项目或目录，再执行批量操作'));
      return;
    }
    const body = JSON.stringify({ ...scope, mode: spec.mode });
    try {
      const pv = await fetch(`/api/modules/ai/tasks/kb/${spec.kind}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...scope, mode: spec.mode, dry_run: true }),
      });
      if (!pv.ok) {
        const err = await pv.text();
        let msg = err;
        try { msg = JSON.parse(err)?.detail || err; } catch { /* 非 JSON 原文 */ }
        toast.error(msg || `批量任务预览失败 (HTTP ${pv.status})`);
        return;
      }
      const preview = await pv.json();
      const total = preview?.total ?? 0;
      if (total === 0) {
        toast.info(t('kb.batchNoDocs', '当前作用域内没有符合条件的文档'));
        return;
      }
      const tokens = Number(preview?.estimated_tokens ?? 0).toLocaleString();
      const [titleKey, titleDefault] = spec.title;
      const [msgKey, msgDefault] = spec.message;
      confirm({
        title: t(titleKey, titleDefault),
        message: t(msgKey, msgDefault, { n: total, tokens }),
        onConfirm: async () => {
          try {
            const r = await fetch(`/api/modules/ai/tasks/kb/${spec.kind}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body,
            });
            if (!r.ok) {
              const err = await r.text();
              let msg = err;
              try { msg = JSON.parse(err)?.detail || err; } catch { /* 非 JSON 原文 */ }
              toast.error(msg || `批量任务启动失败 (HTTP ${r.status})`);
              return;
            }
            toast.success(t('kb.batchStarted', '批量任务已启动'));
            setReindexDoneTotal(null);
            setBatchKind(spec.kind);
            setBatchRunning(true);
            setForcePoll(true);
            loadDocuments();
          } catch (e: any) {
            toast.error(`批量任务启动失败: ${e?.message || e}`);
          }
        },
      });
    } catch (e: any) {
      toast.error(`批量任务预览失败: ${e?.message || e}`);
    }
  };

  const [vectorEnabled, setVectorEnabled] = useState(false);
  // 订阅 configStore 的 vector_enabled，保存 AI 设置后立即生效，无需刷新页面
  const configVectorEnabled = useConfigStore((s) => !!s.config?.vector_enabled);
  useEffect(() => {
    fetch('/api/modules/ai/tasks/kb/stats')
      .then(r => r.ok ? r.json() : null)
      .then(s => {
        setVectorEnabled(!!s?.vector_enabled);
        setServerBatchRunning(!!s?.reindex_progress?.running || !!s?.reembed_progress?.running);
      })
      .catch(() => {});
  }, [activeTab, currentFolderId, configVectorEnabled]);

  // 多用户：其他用户触发的单文档/批量解析不会通知本页，周期刷新 stats 与列表感知。
  // 已有 2s 文档轮询时跳过列表刷新，避免重复请求。
  useEffect(() => {
    const tick = async () => {
      try {
        const s = await fetch('/api/modules/ai/tasks/kb/stats').then((r) => (r.ok ? r.json() : null));
        if (s) {
          setVectorEnabled(!!s.vector_enabled);
          setServerBatchRunning(!!s.reindex_progress?.running || !!s.reembed_progress?.running);
        }
      } catch {
        /* 单次失败忽略 */
      }
      if (!useKnowledgeStore.getState().pollTimer) loadDocuments();
    };
    const timer = window.setInterval(tick, 5000);
    return () => window.clearInterval(timer);
  }, [activeTab, currentFolderId]);
  // 同步到本地 state（保存配置后后端 stats 接口需要重新拉才能拿到最新值，
  // 但 configStore 已经更新了，这里用它当即时源让 UI 立即响应）
  useEffect(() => {
    setVectorEnabled(configVectorEnabled);
  }, [configVectorEnabled]);

  // 单文档重新解析：轮询到该文档进入终态后停止强制轮询
  useEffect(() => {
    if (watchDocId === null) return;
    const target = documents.find((d) => d.id === watchDocId);
    // 前 1 秒不判完成：此时读到的可能还是任务启动前的旧终态
    if (target && !isNonTerminal(target.status) && Date.now() - watchStartedAtRef.current >= 1000) {
      setWatchDocId(null);
      setForcePoll(false);
    }
  }, [documents, watchDocId]);
  // 兜底：文档被筛选/翻页移出当前页时收不到终态，避免无限轮询
  useEffect(() => {
    if (watchDocId === null) return;
    const timer = window.setTimeout(() => {
      setWatchDocId(null);
      setForcePoll(false);
    }, 5 * 60 * 1000);
    return () => window.clearTimeout(timer);
  }, [watchDocId]);

  // 批量任务：轮询对应批次进度，结束后弹出完成卡片
  useEffect(() => {
    if (!batchRunning) return;
    const tick = async () => {
      try {
        const s = await fetch('/api/modules/ai/tasks/kb/stats').then((r) => (r.ok ? r.json() : null));
        if (!s) return;
        const p = batchKind === 'reembed' ? s.reembed_progress : s.reindex_progress;
        // total>0 才认为批次已启动，避免 POST 刚返回、后台线程尚未初始化时误判完成
        if (p && p.total > 0 && !p.running) {
          setBatchRunning(false);
          setForcePoll(false);
          setReindexDoneTotal(p.total);
          loadDocuments();
        }
      } catch {
        /* 单次轮询失败忽略，下次再试 */
      }
    };
    const timer = window.setInterval(tick, 2000);
    return () => window.clearInterval(timer);
  }, [batchRunning, batchKind]);

  // 重新向量化下拉：点击页面其他区域时收起
  useEffect(() => {
    if (!reembedMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (reembedMenuRef.current && !reembedMenuRef.current.contains(e.target as Node)) {
        setReembedMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [reembedMenuOpen]);

  // feishuModalOpen 由 KnowledgeBaseApp 顶部按钮触发，这里监听并初始化飞书空间列表
  useEffect(() => {
    if (feishuModalOpen) {
      setLoadingSpaces(true);
      setFeishuError('');
      listFeishuSpaces()
        .then(spaces => setFeishuSpaces(spaces))
        .catch((err: any) => {
          setFeishuError(err?.message || String(err));
          setFeishuSpaces([]);
        })
        .finally(() => setLoadingSpaces(false));
    }
  }, [feishuModalOpen, listFeishuSpaces]);

  // 缺陷库与用例管理一致：进入后自动选中第一个项目（当前项目失效时也回落到第一个），
  // 项目可在页内下拉切换，不做整页拦截。
  // 与顶部全局项目选择器保持联动
  useEffect(() => {
    if (currentProjectId !== null) {
      if (activeTab === 'defect' && defectProjectId !== currentProjectId) {
        setDefectProjectId(currentProjectId);
      } else if (activeTab === 'case' && caseProjectId !== currentProjectId) {
        setCaseProjectId(currentProjectId);
      }
    }
  }, [activeTab, currentProjectId, defectProjectId, caseProjectId, setDefectProjectId, setCaseProjectId]);

  // 缺陷库与用例库共用实体视图
  const isEntityTab = activeTab === 'defect' || activeTab === 'case';

  return (
    <div style={{ flex: 1, display: 'flex', height: '100%', overflow: 'hidden' }}>
      {/* 左侧目录树：缺陷库不展示文档目录 */}
      {activeTab !== 'defect' && (
        <FolderTree currentFolderId={currentFolderId} onSelectFolder={setCurrentFolderId} />
      )}

      {/* 右侧主工作区 */}
      <div style={{ flex: 1, overflow: 'auto', padding: 16, display: 'flex', flexDirection: 'column' }}>
        {/* 面包屑导航与飞书同步按钮 */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: 13,
            color: 'var(--text-muted, #666)',
            marginBottom: 12,
            padding: '2px 0',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {isEntityTab ? (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  color: 'var(--text-primary, #111)',
                  fontWeight: 600,
                }}
              >
                <Home size={14} />{' '}
                {activeTab === 'case'
                  ? t('kb.allCases', '全部用例')
                  : t('kb.allDefects', '全部缺陷')}
              </span>
            ) : (
              <>
                <span
                  onClick={() => setCurrentFolderId(null)}
                  style={{
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    color: currentFolderId === null ? 'var(--text-primary, #111)' : 'inherit',
                    fontWeight: currentFolderId === null ? 600 : 400,
                  }}
                >
                  <Home size={14} />{' '}
                  {activeTab === 'feishu'
                    ? t('nav.kbFeishu', '飞书文档')
                    : t('kb.allDocuments', '全部文档')}
                </span>

                {breadcrumbs.map((b) => (
                  <React.Fragment key={b.id}>
                    <ChevronRight size={13} style={{ opacity: 0.5 }} />
                    <span
                      onClick={() => setCurrentFolderId(b.id)}
                      style={{
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        color: currentFolderId === b.id ? 'var(--primary, #3b82f6)' : 'inherit',
                        fontWeight: currentFolderId === b.id ? 600 : 400,
                      }}
                    >
                      <Folder size={14} /> {b.name}
                    </span>
                  </React.Fragment>
                ))}
              </>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {/* 批量重新解析：仅处理解析失败的文档 */}
            <button
              onClick={() => handleBatchRun('reparse_failed')}
              disabled={batchDisabled}
              style={{
                ...batchBtnStyle,
                cursor: batchDisabled ? 'not-allowed' : 'pointer',
                opacity: batchDisabled ? 0.55 : 1,
              }}
              title={
                batchDisabled
                  ? t('kb.batchRunningHint', '批量任务进行中')
                  : t('kb.batchReparseBtnHint', '仅对当前作用域内解析失败的文档重新解析并向量化')
              }
            >
              <RefreshCw size={13} />
              {t('kb.batchReparseBtn', '重新解析')}
            </button>

            {/* 批量重新向量化：点击展开 待处理 / 全量 两个选项 */}
            <div ref={reembedMenuRef} style={{ position: 'relative' }}>
              <button
                onClick={() => setReembedMenuOpen((v) => !v)}
                disabled={batchDisabled || !vectorEnabled}
                style={{
                  ...batchBtnStyle,
                  cursor: batchDisabled || !vectorEnabled ? 'not-allowed' : 'pointer',
                  opacity: batchDisabled || !vectorEnabled ? 0.55 : 1,
                }}
                title={
                  !vectorEnabled
                    ? t('kb.reembedRagOff', '当前 RAG 未开启，无法重新向量化')
                    : batchDisabled
                      ? t('kb.batchRunningHint', '批量任务进行中')
                      : t('kb.batchReembedBtnHint', '点击选择待处理或全量重新向量化')
                }
              >
                <Zap size={13} />
                {t('kb.batchReembedBtn', '重新向量化')}
                <ChevronDown size={12} />
              </button>
              {reembedMenuOpen && !batchDisabled && vectorEnabled && (
                <div
                  style={{
                    position: 'absolute',
                    right: 0,
                    top: 'calc(100% + 4px)',
                    zIndex: 20,
                    minWidth: 240,
                    background: 'var(--bg-card, #fff)',
                    border: '1px solid var(--border-color, rgba(148,163,184,0.25))',
                    borderRadius: 6,
                    boxShadow: '0 6px 16px rgba(0,0,0,0.12)',
                    overflow: 'hidden',
                  }}
                >
                  <button onClick={() => handleBatchRun('reembed_pending')} style={batchMenuItemStyle}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}>
                      {t('kb.batchReembedPending', '待处理')}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {t('kb.batchReembedPendingDesc', '未向量化 / 向量化失败的文档')}
                    </div>
                  </button>
                  <button onClick={() => handleBatchRun('reembed_all')} style={batchMenuItemStyle}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}>
                      {t('kb.batchReembedAll', '全量')}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {t('kb.batchReembedAllDesc', '含已就绪文档，修复换模型后的向量空壳')}
                    </div>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 本地文档模式下展示上传区：紧凑尺寸、明确边界、拖拽高亮 */}
        {activeTab === 'local' && (
          <div
            onDrop={onDrop}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onClick={() => inputRef.current?.click()}
            style={{
            border: isDragging
              ? '2px dashed var(--primary, #3b82f6)'
              : '1.5px dashed var(--border-color, #cbd5e1)',
            backgroundColor: isDragging
              ? 'var(--bg-active, rgba(59, 130, 246, 0.08))'
              : 'var(--bg-secondary, #fafafa)',
            borderRadius: 8,
            padding: '12px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 12,
            cursor: 'pointer',
            marginBottom: 12,
            transition: 'all 0.18s ease-in-out',
            boxShadow: isDragging ? '0 0 0 3px rgba(59, 130, 246, 0.15)' : 'none',
          }}
        >
          <div
            style={{
              width: 32,
              height: 32,
              borderRadius: 6,
              backgroundColor: isDragging ? 'var(--primary, #3b82f6)' : 'var(--bg-elevated, #e2e8f0)',
              color: isDragging ? 'var(--text-on-accent)' : 'var(--text-muted, #64748b)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              transition: 'all 0.18s ease',
            }}
          >
            <UploadCloud size={18} />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', textAlign: 'left', minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 500, color: isDragging ? 'var(--primary, #3b82f6)' : 'var(--text-primary, #1e293b)' }}>
              {uploading ? t('kb.uploading') : (
                isDragging
                  ? t('kb.dropToUpload', '松开鼠标即可上传文档')
                  : (currentFolderId && breadcrumbs.length > 0
                    ? t('kb.uploadToFolderHint', { folder: breadcrumbs[breadcrumbs.length - 1].name, defaultValue: `上传文档到「${breadcrumbs[breadcrumbs.length - 1].name}」` })
                    : t('kb.uploadClickHint', '点击或拖拽文件到此处上传'))
              )}
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-muted, #64748b)', marginTop: 2 }}>
              {t('kb.supportedFormats', '支持 .md .txt .pdf .doc .docx .xlsx .xls .pptx .html，单个 ≤ 100MB')}
            </div>
          </div>

          <input
            ref={inputRef}
            type="file"
            accept=".md,.markdown,.txt,.pdf,.doc,.docx,.xlsx,.xls,.pptx,.html,.htm,.png,.jpg,.jpeg"
            onChange={onPick}
            hidden
          />
        </div>
        )}

        {activeTab === 'local' && (
          <p style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 8, display: 'flex', alignItems: 'flex-start', gap: 4 }}>
            <AlertTriangle size={12} strokeWidth={1.5} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{t('kb.docStorageHint')}</span>
          </p>
        )}

        {/* 工具栏：搜索 + 导出全部 */}
        {(docTotal > 0 || searchInput || selectedTags.size > 0 || selectedType) && (
          <>
            <TagFilter
              selectedTags={selectedTags}
              onToggleTag={toggleTag}
              onClearTags={onClearTags}
              selectedType={selectedType}
              onSelectType={onTypeChange}
            />
            <div style={{ marginBottom: 12, display: 'flex', gap: 8 }}>
              <input
                type="text"
                placeholder={t('kb.searchFilenamePlaceholder')}
                value={searchInput}
                onChange={(e) => onSearchChange(e.target.value)}
                style={{
                  flex: 1,
                  background: 'var(--bg-card)',
                  border: '1px solid var(--bg-elevated)',
                  borderRadius: 4,
                  color: 'var(--text-primary)',
                  padding: '6px 8px',
                  fontSize: 13,
                }}
              />
              <a
                href={exportZipUrl()}
                title={t('kb.exportAllZip')}
                style={{
                  background: 'var(--bg-card)',
                  border: '1px solid var(--bg-elevated)',
                  color: 'var(--text-secondary)',
                  borderRadius: 4,
                  padding: '6px 12px',
                  cursor: 'pointer',
                  fontSize: 13,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  textDecoration: 'none',
                  flexShrink: 0,
                }}
              >
                <Upload size={14} /> {t('kb.exportAll')}
              </a>
            </div>
          </>
        )}

        {docTotal === 0 ? (
          <EmptyState message={documents.length === 0 ? t('kb.noDocumentsHint') : t('kb.noMatchingDocuments')} />
        ) : (
          <>
            <div style={{ border: '1px solid var(--bg-card)', borderRadius: 8 }}>
              {documents.map((d) => (
                <DocumentRow
                  key={d.id}
                  doc={d}
                  vectorEnabled={vectorEnabled}
                  folderPath={d.folder_id ? folderPathMap.get(d.folder_id) : undefined}
                  showFolderScope={currentFolderId === null}
                  onSelectFolder={setCurrentFolderId}
                  onDelete={deleteDocument}
                  onPreview={handlePreview}
                  onEditMeta={handleEditMeta}
                  onShowVersions={handleShowVersions}
                  onMove={handleMove}
                  onReindex={handleReindex}
                  onReembed={handleReembed}
                  onPreviewChunks={setChunksDoc}
                />
              ))}
            </div>
            <PaginationBar
              page={page}
              pageSize={pageSize}
              total={docTotal}
              onChange={(p, ps) => loadDocuments({ page: p, page_size: ps })}
            />
          </>
        )}

        {/* 全屏预览/编辑弹窗 */}
        <DocumentViewer doc={previewDoc} open={previewOpen} onOpenChange={setPreviewOpen} />

        {/* 元数据编辑弹窗 */}
        <DocumentMetaEditor doc={metaDoc} open={metaOpen} onOpenChange={setMetaOpen} />

        {/* 移动到目录弹窗 */}
        <MoveDocModal doc={moveDoc} open={moveOpen} onOpenChange={setMoveOpen} />

        {/* 分块预览弹窗 */}
        {chunksDoc && (
          <ChunksViewer docId={chunksDoc.id} filename={chunksDoc.filename} onOpenChange={(open) => !open && setChunksDoc(null)} />
        )}

        {/* 飞书知识库空间同步弹窗 */}
        {feishuModalOpen && (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(0,0,0,0.5)',
              zIndex: 3000,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
            onClick={() => setFeishuModalOpen(false)}
          >
            <div
              style={{
                width: 480,
                background: 'var(--bg-base, #fff)',
                borderRadius: 8,
                padding: 20,
                boxShadow: '0 8px 30px rgba(0,0,0,0.2)',
                display: 'flex',
                flexDirection: 'column',
                gap: 16,
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 15, fontWeight: 600 }}>
                  <Globe size={18} style={{ color: 'var(--info)' }} />
                  同步飞书知识库空间 (Wiki)
                </div>
                <button
                  onClick={() => setFeishuModalOpen(false)}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 16, color: 'var(--text-secondary)' }}
                >
                  ✕
                </button>
              </div>

              <div style={{ fontSize: 12, color: 'var(--text-muted, #64748b)', lineHeight: 1.5 }}>
                系统将递归拉取飞书知识库目录树并在本地建立镜像目录，自动将 Doc/Docx 转为 Markdown，Sheet 转为 Excel，PDF 下载源格式（PPT 自动忽略）。
              </div>

              {feishuError && (
                <div
                  style={{
                    display: 'flex',
                    gap: 8,
                    alignItems: 'flex-start',
                    background: 'rgba(239, 68, 68, 0.08)',
                    border: '1px solid rgba(239, 68, 68, 0.3)',
                    borderRadius: 6,
                    padding: '10px 12px',
                    fontSize: 12,
                    color: 'var(--error)',
                    lineHeight: 1.5,
                  }}
                >
                  <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>{feishuError}</span>
                </div>
              )}

              {loadingSpaces ? (
                <div style={{ textAlign: 'center', padding: '24px 0', fontSize: 13, color: 'var(--text-secondary)' }}>
                  正在连接飞书开放平台获取知识库列表...
                </div>
              ) : feishuSpaces.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 220, overflowY: 'auto' }}>
                  <div style={{ fontSize: 12, fontWeight: 500 }}>选择已授权的知识库空间：</div>
                  {feishuSpaces.map((s) => (
                    <div
                      key={s.space_id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '10px 12px',
                        borderRadius: 6,
                        border: '1px solid var(--border-color, #e2e8f0)',
                        background: 'var(--bg-secondary, #f8fafc)',
                      }}
                    >
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 500 }}>{s.name}</div>
                        <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>ID: {s.space_id}</div>
                      </div>
                      <button
                        disabled={syncingFeishu}
                        onClick={async () => {
                          try {
                            const res = await syncFeishuSpace(s.space_id);
                            toast.success(t('kb.syncSuccess', '同步成功！已拉取 {{n}} 个文档', { n: res.result?.synced_count || 0 }));
                            setFeishuModalOpen(false);
                          } catch (err: any) {
                            toast.error(t('kb.syncFailed', '同步失败: {{msg}}', { msg: err.message }));
                          }
                        }}
                        style={{
                          background: 'var(--info)',
                          color: 'var(--text-on-accent)',
                          border: 'none',
                          borderRadius: 4,
                          padding: '5px 12px',
                          fontSize: 12,
                          cursor: 'pointer',
                          fontWeight: 500,
                        }}
                      >
                        {syncingFeishu ? '同步中...' : '开始同步'}
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {!feishuError && (
                    <div style={{ fontSize: 12, color: 'var(--text-secondary, #475569)' }}>
                      暂未自动列出空间（飞书机器人可能未直接加入空间成员）。您可以直接输入飞书知识库 Space ID：
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      type="text"
                      placeholder="例如: 7123456789012345678"
                      value={syncSpaceIdInput}
                      onChange={(e) => setSyncSpaceIdInput(e.target.value)}
                      style={{
                        flex: 1,
                        padding: '6px 10px',
                        fontSize: 13,
                        borderRadius: 4,
                        border: '1px solid var(--border-color, #cbd5e1)',
                        outline: 'none',
                      }}
                    />
                    <button
                      disabled={!syncSpaceIdInput.trim() || syncingFeishu}
                      onClick={async () => {
                        try {
                          const res = await syncFeishuSpace(syncSpaceIdInput.trim());
                          toast.success(t('kb.syncSuccess', '同步成功！已拉取 {{n}} 个文档', { n: res.result?.synced_count || 0 }));
                          setFeishuModalOpen(false);
                          setSyncSpaceIdInput('');
                        } catch (err: any) {
                          toast.error(t('kb.syncFailed', '同步失败: {{msg}}', { msg: err.message }));
                        }
                      }}
                      style={{
                        background: syncSpaceIdInput.trim() ? 'var(--info)' : 'var(--track)',
                        color: 'var(--text-on-accent)',
                        border: 'none',
                        borderRadius: 4,
                        padding: '6px 14px',
                        fontSize: 13,
                        cursor: syncSpaceIdInput.trim() ? 'pointer' : 'not-allowed',
                        fontWeight: 500,
                      }}
                    >
                      {syncingFeishu ? '同步中...' : '立即同步'}
                    </button>
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                <button
                  onClick={() => setFeishuModalOpen(false)}
                  style={{
                    background: 'var(--bg-elevated, #f1f5f9)',
                    border: '1px solid var(--border-color, #cbd5e1)',
                    borderRadius: 4,
                    padding: '6px 14px',
                    fontSize: 12,
                    cursor: 'pointer',
                  }}
                >
                  关闭
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 批量重新解析完成提示（右下角卡片，可手动关闭） */}
        {reindexDoneTotal !== null && (
          <div
            style={{
              position: 'fixed',
              right: 20,
              bottom: 20,
              width: 300,
              background: 'var(--bg-base, #fff)',
              border: '1px solid var(--border-color, #e2e8f0)',
              borderRadius: 8,
              boxShadow: '0 8px 24px rgba(0,0,0,0.18)',
              padding: '12px 14px',
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8,
              zIndex: 2500,
            }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary, #1e293b)' }}>
                {t('kb.batchDoneTitle', '批量任务完成')}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary, #475569)', marginTop: 4 }}>
                {t('kb.batchDoneMsg', '共处理 {{n}} 个文档', { n: reindexDoneTotal })}
              </div>
            </div>
            <button
              onClick={() => setReindexDoneTotal(null)}
              title={t('kb.close', '关闭')}
              aria-label={t('kb.close', '关闭')}
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted, #64748b)', padding: 0, display: 'flex' }}
            >
              <X size={16} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

