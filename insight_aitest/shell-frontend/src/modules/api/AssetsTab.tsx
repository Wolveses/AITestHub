import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Bot, FilePlus2, KeyRound, Loader2, Play, RefreshCw, Send, Trash2, VolumeX, X, Upload } from 'lucide-react';
import { useProjectStore } from '../../shared/store/projectStore';
import { useConfirmStore } from '../../shared/store/confirmStore';
import { useCapabilitiesStore } from '@/shared/store/capabilitiesStore';
import { useIsMobile } from '../../shared/hooks/useIsMobile';
import { EnvironmentSelect } from './components/EnvironmentSelect';
import { HarImportModal } from './components/HarImportModal';
import { useEnvStore } from './store/envStore';
import { useAssetStore, type ApiAsset, type AiMeta, type AuthTokenInfo, type DebugResult, type EnhanceProgress, fetchEnhanceProgress } from './store/assetStore';

const METHODS = ['', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

function methodColor(method: string) {
  switch (method.toUpperCase()) {
    case 'GET':
      return 'var(--info)';
    case 'POST':
      return 'var(--success)';
    case 'PUT':
      return 'var(--warning)';
    case 'PATCH':
      return 'var(--violet)';
    case 'DELETE':
      return 'var(--error)';
    default:
      return 'var(--text-secondary)';
  }
}

function statusColor(status: number) {
  if (status < 300) return 'var(--success)';
  if (status < 400) return 'var(--info)';
  if (status < 500) return 'var(--warning)';
  return 'var(--error)';
}

function pretty(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

const boxStyle: CSSProperties = {
  background: 'var(--bg-card)',
  borderRadius: 4,
  padding: 8,
  fontSize: 12,
  fontFamily: 'monospace',
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-all',
  maxHeight: 260,
  overflow: 'auto',
};

const inputStyle: CSSProperties = {
  background: 'var(--bg-card)',
  color: 'var(--text-primary)',
  border: '1px solid var(--bg-card)',
  borderRadius: 4,
  padding: '4px 8px',
  fontSize: 12,
};

const btnStyle = (disabled = false): CSSProperties => ({
  background: 'var(--bg-card)',
  color: 'var(--text-primary)',
  border: '1px solid var(--bg-card)',
  borderRadius: 4,
  padding: '4px 10px',
  fontSize: 12,
  cursor: disabled ? 'not-allowed' : 'pointer',
  opacity: disabled ? 0.5 : 1,
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
});

export function AssetsTab() {
  const { t } = useTranslation();
  const aiAssistEnabled = useCapabilitiesStore((s) => s.aiAssistEnabled);
  const currentProjectId = useProjectStore((s) => s.currentProjectId);
  const confirm = useConfirmStore((s) => s.confirm);
  const isMobile = useIsMobile();
  const {
    items, total, loading, selectedId, checkedIds,
    loadAssets, selectAsset, updateAsset, deleteAsset, enhanceAsset, debugAsset, fetchAuthToken, toCase,
    toggleCheck, setChecked, deleteChecked,
  } = useAssetStore();

  const [method, setMethod] = useState('');
  const [keyword, setKeyword] = useState('');
  const [hideNoise, setHideNoise] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(20);
  const [busy, setBusy] = useState(false);
  const [enhancing, setEnhancing] = useState(false);
  const [meta, setMeta] = useState<AiMeta | null>(null);
  const [progress, setProgress] = useState<EnhanceProgress | null>(null);
  const prevRunning = useRef(false);

  // 在线调试：仅前端临时状态，退出或切换资产即清空，不落库
  const [debugMode, setDebugMode] = useState(false);
  const [debugMethod, setDebugMethod] = useState('GET');
  const [debugUrl, setDebugUrl] = useState('');
  const [debugHeaders, setDebugHeaders] = useState<{ name: string; value: string }[]>([]);
  const [debugBody, setDebugBody] = useState('');
  const [debugTab, setDebugTab] = useState<'headers' | 'body'>('headers');
  const [sending, setSending] = useState(false);
  const [debugResp, setDebugResp] = useState<DebugResult | null>(null);
  const [respTab, setRespTab] = useState<'body' | 'headers'>('body');
  // 认证：项目级前置 token（仅内存，可手动改，再次获取即刷新）
  const [debugEnvId, setDebugEnvId] = useState<number | null>(null);
  const [authToken, setAuthToken] = useState('');
  const [authInfo, setAuthInfo] = useState<AuthTokenInfo | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [showHarModal, setShowHarModal] = useState(false);

  // 组合用例：多选资产串联成一条流程，入口已迁移到「用例执行 → 新建用例」

  const query = useMemo(
    () => ({ project_id: currentProjectId, method, keyword, hide_noise: hideNoise, page, page_size: pageSize }),
    [currentProjectId, method, keyword, hideNoise, page, pageSize],
  );

  useEffect(() => { loadAssets(query).catch((e) => toast.error(String(e))); }, [loadAssets, query]);

  useEffect(() => {
    setMeta(null);
    setDebugMode(false);
    setDebugResp(null);
    setAuthToken('');
    setAuthInfo(null);
    setDebugEnvId(null);
  }, [selectedId]);

  // 轮询后台自动整理进度：运行中每 2 秒刷新，结束后重载列表并提示
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const tick = async () => {
      try {
        const p = await fetchEnhanceProgress(currentProjectId);
        if (cancelled) return;
        setProgress(p);
        if (p.status === 'running') {
          prevRunning.current = true;
          timer = window.setTimeout(tick, 2000);
        } else if (prevRunning.current) {
          prevRunning.current = false;
          const st = useAssetStore.getState();
          await st.loadAssets(st.lastQuery);
          if (p.done > 0) toast.success(t('api.aiAutoDone', { count: p.done }));
        }
      } catch {
        if (!cancelled) timer = window.setTimeout(tick, 5000);
      }
    };
    tick();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [currentProjectId, t]);

  const selected: ApiAsset | undefined = items.find((it) => it.id === selectedId);
  const pages = Math.max(1, Math.ceil(total / pageSize));

  const refresh = () => loadAssets(query).catch((e) => toast.error(String(e)));

  const run = async (action: () => Promise<void>, okMsg?: string) => {
    setBusy(true);
    try {
      await action();
      if (okMsg) toast.success(okMsg);
    } catch (e) {
      toast.error(String(e));
    } finally {
      setBusy(false);
    }
  };

  const enterDebug = () => {
    if (!selected) return;
    const envs = useEnvStore.getState().envs;
    const defaultEnv = envs.find((e) => e.is_default) || envs[0];
    const initialEnvId = defaultEnv ? defaultEnv.id : null;
    const base = defaultEnv ? defaultEnv.base_url : '';

    setDebugEnvId(initialEnvId);
    setDebugMethod(selected.method || 'GET');
    setDebugUrl(`${(base || '').replace(/\/$/, '')}${selected.path || ''}`);
    setDebugHeaders(
      Object.entries(selected.headers || {}).map(([name, value]) => ({ name, value: String(value) })),
    );
    setDebugBody(selected.body == null ? '' : pretty(selected.body));
    setDebugTab('headers');
    setRespTab('body');
    setDebugResp(null);
    setDebugMode(true);

    // 进入调试时自动获取已启用环境的 Token 组装 Bearer
    fetchToken(initialEnvId);
  };

  const exitDebug = () => {
    setDebugMode(false);
    setDebugResp(null);
    setDebugHeaders([]);
    setDebugBody('');
    setDebugUrl('');
    setAuthToken('');
    setAuthInfo(null);
    setDebugEnvId(null);
  };

  const authHeaderValue = (info: AuthTokenInfo, token: string) => `${info.prefix}${token}`;

  const applyAuthHeader = (info: AuthTokenInfo, token: string) => {
    const name = info.header_name;
    const value = authHeaderValue(info, token);
    setDebugHeaders((prev) => {
      const idx = prev.findIndex((h) => h.name.trim().toLowerCase() === name.toLowerCase());
      return idx >= 0
        ? prev.map((h, i) => (i === idx ? { ...h, value } : h))
        : [...prev, { name, value }];
    });
  };

  const fetchToken = async (targetEnvId?: number | null) => {
    if (!selected) return;
    const targetId = targetEnvId !== undefined ? targetEnvId : debugEnvId;
    setAuthLoading(true);
    try {
      const info = await fetchAuthToken(selected.id, targetId);
      setAuthInfo(info);
      setAuthToken(info.token);
      applyAuthHeader(info, info.token);
      toast.success(t('api.authFetched', { env: info.env_name || '-' }));
    } catch (e) {
      toast.error(String(e));
    } finally {
      setAuthLoading(false);
    }
  };

  const handleEnvChange = (newEnvId: number | null) => {
    setDebugEnvId(newEnvId);
    if (!selected) return;
    const envs = useEnvStore.getState().envs;
    const targetEnv = envs.find((e) => e.id === newEnvId);
    if (targetEnv && targetEnv.base_url) {
      const base = targetEnv.base_url.replace(/\/$/, '');
      const path = selected.path || '';
      setDebugUrl(`${base}${path}`);
    }
    // 切换环境后自动重新获取 token
    fetchToken(newEnvId);
  };

  const updateAuthToken = (v: string) => {
    setAuthToken(v);
    if (authInfo) applyAuthHeader(authInfo, v);
  };

  const sendDebug = async () => {
    if (!selected) return;
    if (!authToken.trim()) {
      toast.error(t('api.authRequired'));
      return;
    }
    if (!debugUrl.trim()) {
      toast.error(t('api.urlRequired'));
      return;
    }
    const headers: Record<string, string> = {};
    debugHeaders.forEach((h) => {
      if (h.name.trim()) headers[h.name.trim()] = h.value;
    });
    if (authInfo) {
      headers[authInfo.header_name] = authHeaderValue(authInfo, authToken.trim());
    }
    let parsedBody: unknown = null;
    if (debugBody.trim()) {
      try {
        parsedBody = JSON.parse(debugBody);
      } catch {
        parsedBody = debugBody;
      }
    }
    setSending(true);
    try {
      const r = await debugAsset(selected.id, {
        method: debugMethod,
        url: debugUrl.trim(),
        headers,
        body: parsedBody,
      });
      setDebugResp(r);
      setRespTab('body');
    } catch (e) {
      toast.error(String(e));
    } finally {
      setSending(false);
    }
  };

  const respBodyText = debugResp
    ? (() => {
        try {
          return pretty(JSON.parse(debugResp.body));
        } catch {
          return debugResp.body;
        }
      })()
    : '';

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      {/* 顶部全局工具栏：跨越全宽向右拓展 */}
      <div style={{
        padding: '8px 16px',
        borderBottom: '1px solid var(--bg-card)',
        display: 'flex',
        flexWrap: 'wrap',
        gap: 8,
        alignItems: 'center',
        flexShrink: 0,
        background: 'var(--bg-base)',
      }}>
        <select
          style={inputStyle}
          value={method}
          onChange={(e) => {
            setMethod(e.target.value);
            setPage(1);
          }}
        >
          {METHODS.map((m) => <option key={m} value={m}>{m || t('api.allMethods')}</option>)}
        </select>
        <input
          style={{ ...inputStyle, width: 220 }}
          placeholder={t('api.searchPath')}
          value={keyword}
          onChange={(e) => { setKeyword(e.target.value); setPage(1); }}
        />
        <label style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
          <input type="checkbox" checked={hideNoise} onChange={(e) => { setHideNoise(e.target.checked); setPage(1); }} />
          {t('api.hideNoise')}
        </label>
        {checkedIds.length > 0 && (
          <button
            style={btnStyle(busy)}
            disabled={busy}
            onClick={() => {
              confirm({
                title: t('api.batchDelete', '批量删除'),
                message: t('api.batchDeleteConfirm', { count: checkedIds.length }),
                variant: 'danger',
                onConfirm: () => {
                  run(async () => {
                    const deleted = await deleteChecked();
                    toast.success(`${t('api.deleteDone')}（${deleted}）`);
                  });
                },
              });
            }}
          >
            <Trash2 size={12} strokeWidth={1.5} /> {t('api.batchDelete')} ({checkedIds.length})
          </button>
        )}
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            style={{
              ...btnStyle(false),
              background: 'rgba(59, 130, 246, 0.08)',
              borderColor: 'rgba(59, 130, 246, 0.3)',
              color: 'var(--accent)',
              fontWeight: 500,
            }}
            onClick={() => setShowHarModal(true)}
            title="粘贴浏览器/抓包工具的 HAR 文本导入接口"
          >
            <Upload size={12} strokeWidth={1.8} /> 导入 HAR
          </button>
          <button style={btnStyle(loading)} disabled={loading} onClick={refresh}>
            <RefreshCw size={12} strokeWidth={1.5} /> {t('api.refresh')}
          </button>
        </div>
      </div>

      {/* 主体两栏：左侧列表区域与右侧详情区域顶部对齐 */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: isMobile ? 'column' : 'row', overflow: 'hidden' }}>
        <div style={{
          width: isMobile ? '100%' : 420,
          borderRight: isMobile ? 'none' : '1px solid var(--bg-card)',
          borderBottom: isMobile ? '1px solid var(--bg-card)' : 'none',
          display: 'flex', flexDirection: 'column', minHeight: 0,
          ...(isMobile ? { maxHeight: 360 } : {}),
        }}>
          {/* 列表区域顶部锁定展示全选栏 */}
          <div style={{
            padding: '7px 12px',
            borderBottom: '1px solid var(--bg-card)',
            background: 'var(--bg-elevated)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: 12,
            flexShrink: 0,
            userSelect: 'none',
          }}>
            <label style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              cursor: items.length > 0 ? 'pointer' : 'default',
              color: 'var(--text-secondary)',
              fontWeight: 500,
            }}>
              <input
                type="checkbox"
                disabled={items.length === 0}
                checked={items.length > 0 && items.every((it) => checkedIds.includes(it.id))}
                onChange={(e) => setChecked(
                  e.target.checked
                    ? Array.from(new Set([...checkedIds, ...items.map((it) => it.id)]))
                    : checkedIds.filter((id) => !items.some((it) => it.id === id)),
                )}
              />
              <span>{t('api.selectAll')}</span>
            </label>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              {checkedIds.length > 0 ? `已选 ${checkedIds.length} 项` : `本页 ${items.length} 条`}
            </span>
          </div>

          <div style={{ flex: 1, overflow: 'auto' }}>
            {loading && <div style={{ padding: 12, fontSize: 12, color: 'var(--text-muted)' }}>{t('api.loading')}</div>}
            {!loading && items.length === 0 && (
              <div style={{ padding: 16, fontSize: 12, color: 'var(--text-muted)' }}>{t('api.noAssets')}</div>
            )}
            {items.map((it) => {
              const active = it.id === selectedId
              const aiRunning = progress?.status === 'running' && progress.pending_ids.includes(it.id)
              const aiDone = progress?.done_ids.includes(it.id)
              return (
                <div
                  key={it.id}
                  onClick={() => selectAsset(it.id).catch((e) => toast.error(String(e)))}
                  style={{
                    padding: '8px 12px',
                    paddingLeft: active ? 10 : 12,
                    borderBottom: '1px solid var(--bg-card)',
                    borderLeft: `2px solid ${active ? 'var(--accent)' : 'transparent'}`,
                    cursor: 'pointer',
                    background: active ? 'color-mix(in srgb, var(--accent) 12%, transparent)' : 'transparent',
                    opacity: active ? 1 : it.is_noise ? 0.55 : 1,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                    <input
                      type="checkbox"
                      checked={checkedIds.includes(it.id)}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => toggleCheck(it.id)}
                    />
                    <span style={{ color: methodColor(it.method), fontWeight: 700, minWidth: 46 }}>{it.method}</span>
                    <span style={{
                      flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                      color: active ? 'var(--accent)' : undefined,
                      fontWeight: active ? 600 : 400,
                    }}>{it.title || it.path_template || it.path}</span>
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 2, fontSize: 11, color: 'var(--text-muted)' }}>
                    <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: 'monospace' }}>
                      {it.path_template || it.path}
                    </span>
                    {it.is_noise && <span>{t('api.noiseTag')}</span>}
                    {aiRunning
                      ? <span style={{ color: 'var(--warning)', fontWeight: 600 }}>{t('api.aiRowRunning')}</span>
                      : (it.ai_meta || aiDone) && <span>{t('api.aiTag')}</span>}
                  </div>
                </div>
              )
            })}
          </div>

          <div style={{ padding: '6px 12px', borderTop: '1px solid var(--bg-card)', display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--text-secondary)' }}>
            <span>{t('api.totalAssets', { total })}</span>
            {progress?.status === 'running' && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--warning)' }}>
                <Loader2 size={12} className="animate-spin" />
                {t('api.aiAutoRunning', { done: progress.done + progress.failed, total: progress.total })}
              </span>
            )}
            <button style={btnStyle(page <= 1)} disabled={page <= 1} onClick={() => setPage(page - 1)}>‹</button>
            <span>{page}/{pages}</span>
            <button style={btnStyle(page >= pages)} disabled={page >= pages} onClick={() => setPage(page + 1)}>›</button>
          </div>
        </div>

        <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          <div style={{ padding: '8px 16px', borderBottom: '1px solid var(--bg-card)', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13, flex: 1, minWidth: 80 }}>{selected ? `${selected.method} ${selected.path_template || selected.path}` : t('api.selectAsset')}</span>
            {progress?.status === 'running' && selected && progress.pending_ids.includes(selected.id) && (
              <span style={{ fontSize: 11, color: 'var(--warning)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Loader2 size={11} className="animate-spin" /> {t('api.aiEnhancingDetail')}
              </span>
            )}
            {selected && (debugMode ? (
              <button style={btnStyle(sending)} disabled={sending} onClick={exitDebug}>
                <X size={12} strokeWidth={1.5} /> {t('api.exitDebug')}
              </button>
            ) : (
              <>
                <button
                  style={btnStyle(busy || enhancing || !aiAssistEnabled)}
                  disabled={busy || enhancing || !aiAssistEnabled}
                  title={!aiAssistEnabled ? '系统设置已关闭「LLM 自动化辅助能力」，暂不可使用 AI 整理' : undefined}
                  onClick={async () => {
                  setEnhancing(true);
                  setMeta(null);
                  toast.loading(t('api.aiEnhancing'), { id: 'asset-enhance' });
                  try {
                    const result = await enhanceAsset(selected.id);
                    // 整理完成后自动应用并持久化到接口资产
                    await updateAsset(selected.id, {
                      title: result.title || selected.title,
                      path_template: result.path_template || selected.path_template,
                      is_noise: typeof result.is_noise === 'boolean' ? result.is_noise : selected.is_noise,
                      ai_meta: result,
                    });
                    setMeta(null);
                    toast.success('AI 整理完成并已自动应用保存！', { id: 'asset-enhance' });
                  } catch (e) {
                    toast.error(String(e), { id: 'asset-enhance' });
                  } finally {
                    setEnhancing(false);
                  }
                }}>
                  {enhancing
                    ? <Loader2 size={12} strokeWidth={1.5} className="animate-spin" />
                    : <Bot size={12} strokeWidth={1.5} />}
                  {enhancing ? t('api.aiEnhancing') : t('api.aiEnhance')}
                </button>
                <button style={btnStyle(busy)} disabled={busy} onClick={() => run(async () => {
                  await updateAsset(selected.id, { is_noise: !selected.is_noise });
                }, selected.is_noise ? t('api.unmarkNoise') : t('api.markNoise'))}>
                  <VolumeX size={12} strokeWidth={1.5} /> {selected.is_noise ? t('api.unmarkNoise') : t('api.markNoise')}
                </button>
                <button style={btnStyle(busy)} disabled={busy} onClick={() => run(async () => {
                  const caseId = await toCase(selected.id);
                  toast.success(t('api.toCaseDone', { id: caseId }));
                })}>
                  <FilePlus2 size={12} strokeWidth={1.5} /> {t('api.toCase')}
                </button>
                <button style={btnStyle(busy)} disabled={busy} onClick={() => {
                  confirm({
                    title: t('api.delete', '删除接口资产'),
                    message: `确定要删除接口「${selected.method} ${selected.path_template || selected.path}」吗？此操作不可撤销。`,
                    variant: 'danger',
                    onConfirm: () => {
                      run(async () => {
                        await deleteAsset(selected.id);
                        toast.success(t('api.deleteDone'));
                      });
                    },
                  });
                }}>
                  <Trash2 size={12} strokeWidth={1.5} /> {t('api.delete')}
                </button>
                <button style={btnStyle(busy)} disabled={busy} onClick={enterDebug}>
                  <Play size={12} strokeWidth={1.5} /> {t('api.debug')}
                </button>
              </>
            ))}
          </div>

        <div style={{ flex: 1, overflow: 'auto', padding: 16 }}>
          {!selected && <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{t('api.selectAssetHint')}</div>}
          {selected && debugMode && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{t('api.debugHint')}</div>

              <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)', minWidth: 32 }}>{t('api.env', '环境')}</span>
                <EnvironmentSelect
                  value={debugEnvId}
                  onChange={handleEnvChange}
                  style={{ minWidth: 160, padding: '5px 8px' }}
                />
              </div>

              <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                <select
                  style={{ ...inputStyle, width: 96, fontWeight: 700, color: methodColor(debugMethod) }}
                  value={debugMethod}
                  onChange={(e) => setDebugMethod(e.target.value)}
                >
                  {['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
                <input
                  style={{ ...inputStyle, flex: 1, minWidth: 220, fontFamily: 'monospace' }}
                  value={debugUrl}
                  onChange={(e) => setDebugUrl(e.target.value)}
                  placeholder="https://..."
                  onKeyDown={(e) => { if (e.key === 'Enter' && !sending) sendDebug(); }}
                />
                <button
                  style={{
                    background: 'var(--accent)', color: 'var(--text-on-accent)', border: 'none', borderRadius: 4,
                    padding: '5px 16px', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4,
                    cursor: sending ? 'not-allowed' : 'pointer', opacity: sending ? 0.6 : 1,
                  }}
                  disabled={sending}
                  onClick={sendDebug}
                >
                  {sending
                    ? <Loader2 size={12} className="animate-spin" />
                    : <Send size={12} strokeWidth={1.5} />}
                  {sending ? t('api.sending') : t('api.send')}
                </button>
              </div>

              <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)', minWidth: 32 }}>{t('api.auth')}</span>
                <input
                  style={{ ...inputStyle, flex: 1, minWidth: 220, fontFamily: 'monospace' }}
                  value={authToken}
                  onChange={(e) => updateAuthToken(e.target.value)}
                  placeholder={t('api.authPlaceholder')}
                />
                <button style={btnStyle(authLoading)} disabled={authLoading} onClick={() => fetchToken()}>
                  {authLoading
                    ? <Loader2 size={12} strokeWidth={1.5} className="animate-spin" />
                    : <KeyRound size={12} strokeWidth={1.5} />}
                  {authLoading ? t('api.authFetching') : t('api.authFetch')}
                </button>
              </div>
              {authInfo && (
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  {t('api.authSource', { env: authInfo.env_name || '-', inject: authInfo.inject })}
                </div>
              )}

              <div style={{ display: 'flex', gap: 12, borderBottom: '1px solid var(--bg-card)' }}>
                {(['headers', 'body'] as const).map((tab) => (
                  <button
                    key={tab}
                    onClick={() => setDebugTab(tab)}
                    style={{
                      background: 'none', border: 'none', padding: '4px 8px', fontSize: 12, cursor: 'pointer',
                      borderBottom: `2px solid ${debugTab === tab ? 'var(--accent)' : 'transparent'}`,
                      color: debugTab === tab ? 'var(--text-primary)' : 'var(--text-secondary)',
                    }}
                  >
                    {tab === 'headers'
                      ? `${t('api.reqHeaders')} (${debugHeaders.filter((h) => h.name.trim()).length})`
                      : t('api.reqBody')}
                  </button>
                ))}
              </div>

              {debugTab === 'headers' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {debugHeaders.map((h, i) => (
                    <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 26px', gap: 6 }}>
                      <input
                        style={{ ...inputStyle, fontFamily: 'monospace' }}
                        placeholder={t('api.headerName')}
                        value={h.name}
                        onChange={(e) => setDebugHeaders(debugHeaders.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                      />
                      <input
                        style={{ ...inputStyle, fontFamily: 'monospace' }}
                        placeholder={t('api.headerValue')}
                        value={h.value}
                        onChange={(e) => setDebugHeaders(debugHeaders.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
                      />
                      <button
                        style={{ ...btnStyle(), justifyContent: 'center', padding: 0 }}
                        onClick={() => setDebugHeaders(debugHeaders.filter((_, j) => j !== i))}
                      >
                        <X size={12} strokeWidth={1.5} />
                      </button>
                    </div>
                  ))}
                  <button
                    style={{ ...btnStyle(), alignSelf: 'flex-start' }}
                    onClick={() => setDebugHeaders([...debugHeaders, { name: '', value: '' }])}
                  >
                    {t('api.addHeader')}
                  </button>
                </div>
              ) : (
                <textarea
                  style={{ ...inputStyle, minHeight: 160, fontFamily: 'monospace', lineHeight: 1.6 }}
                  value={debugBody}
                  onChange={(e) => setDebugBody(e.target.value)}
                  placeholder='{"key": "value"}'
                />
              )}

              {debugResp && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12 }}>
                    <span style={{ color: 'var(--text-secondary)' }}>{t('api.response')}</span>
                    <span style={{
                      background: statusColor(debugResp.status), color: 'var(--text-on-accent)',
                      borderRadius: 4, padding: '1px 8px', fontWeight: 700,
                    }}>{debugResp.status}</span>
                    <span style={{ color: 'var(--text-muted)' }}>{debugResp.content_type}</span>
                    <span style={{ color: 'var(--text-muted)' }}>
                      {t('api.debugElapsed', { ms: debugResp.elapsed_ms, size: debugResp.size })}
                    </span>
                    {debugResp.truncated && <span style={{ color: 'var(--warning)' }}>{t('api.debugTruncated')}</span>}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'monospace', wordBreak: 'break-all' }}>
                    {debugResp.url}
                  </div>
                  <div style={{ display: 'flex', gap: 12, borderBottom: '1px solid var(--bg-card)' }}>
                    {(['body', 'headers'] as const).map((tab) => (
                      <button
                        key={tab}
                        onClick={() => setRespTab(tab)}
                        style={{
                          background: 'none', border: 'none', padding: '4px 8px', fontSize: 12, cursor: 'pointer',
                          borderBottom: `2px solid ${respTab === tab ? 'var(--accent)' : 'transparent'}`,
                          color: respTab === tab ? 'var(--text-primary)' : 'var(--text-secondary)',
                        }}
                      >
                        {tab === 'body' ? t('api.respBody') : t('api.respHeaders')}
                      </button>
                    ))}
                  </div>
                  <div style={boxStyle}>
                    {respTab === 'body' ? (respBodyText || t('api.respEmpty')) : pretty(debugResp.headers)}
                  </div>
                </div>
              )}
            </div>
          )}

          {selected && !debugMode && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {enhancing && (
                <div style={{ border: '1px solid var(--accent)', borderRadius: 6, padding: 12, fontSize: 12, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Loader2 size={14} className="animate-spin" />
                  {t('api.aiEnhancingHint')}
                </div>
              )}
              {meta && (
                <div style={{ border: '1px dashed var(--accent)', borderRadius: 6, padding: 12, fontSize: 12, lineHeight: 1.7 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                    <strong>{t('api.aiSuggest')} <span style={{ color: 'var(--accent)', fontWeight: 400 }}>（{t('api.aiPending')}）</span></strong>
                    <button style={btnStyle(busy)} disabled={busy} onClick={() => run(async () => {
                      await updateAsset(selected.id, {
                        title: meta.title,
                        path_template: meta.path_template,
                        is_noise: meta.is_noise,
                        ai_meta: meta,
                      });
                      // 清除未应用建议，改由「AI 整理结果（已保存）」实时展示
                      setMeta(null);
                      toast.success(t('api.applyDone'));
                    })}>{t('api.apply')}</button>
                  </div>
                  {meta.title && <div>{t('api.assetName')}：{meta.title}</div>}
                  {meta.summary && <div>{t('api.summary')}：{meta.summary}</div>}
                  {meta.path_template && <div>{t('api.pathTemplate')}：{meta.path_template}</div>}
                  {meta.is_noise && <div>{t('api.noiseReason')}：{meta.noise_reason || '-'}</div>}
                  {meta.variables?.length ? (
                    <div>{t('api.variables')}：{meta.variables.map((v) => v.name).join(', ')}</div>
                  ) : null}
                  {meta.model && <div style={{ color: 'var(--text-muted)' }}>{t('api.model')}：{meta.model}</div>}
                </div>
              )}

              {selected.ai_meta && !meta && (
                <div style={{ border: '1px solid var(--bg-card)', borderRadius: 6, padding: 12, fontSize: 12, lineHeight: 1.7 }}>
                  <strong style={{ display: 'block', marginBottom: 6 }}>{t('api.aiResultSaved')}</strong>
                  {selected.ai_meta.title && <div>{t('api.assetName')}：{selected.ai_meta.title}</div>}
                  {selected.ai_meta.summary && <div>{t('api.summary')}：{selected.ai_meta.summary}</div>}
                  {selected.ai_meta.path_template && <div>{t('api.pathTemplate')}：{selected.ai_meta.path_template}</div>}
                  {selected.ai_meta.is_noise && <div>{t('api.noiseReason')}：{selected.ai_meta.noise_reason || '-'}</div>}
                  {selected.ai_meta.variables?.length ? (
                    <div>{t('api.variables')}：{selected.ai_meta.variables.map((v) => v.name).join(', ')}</div>
                  ) : null}
                  {selected.ai_meta.model && <div style={{ color: 'var(--text-muted)' }}>{t('api.model')}：{selected.ai_meta.model}</div>}
                </div>
              )}

              <div>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 8 }}>
                  {t('api.request')} · <span style={{ fontFamily: 'monospace', fontWeight: 400 }}>{selected.path}</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>
                      {t('api.requestHeaders', '请求头 (Headers)')}
                    </div>
                    <div style={boxStyle}>
                      {pretty(selected.headers) || t('api.emptyHeaders', '无自定义请求头')}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>
                      {t('api.requestBody', '请求体 (Body)')}
                    </div>
                    <div style={boxStyle}>
                      {selected.body != null ? pretty(selected.body) : t('api.emptyBody', '无请求体')}
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 8 }}>
                  {t('api.response')} · {selected.response_status} · {selected.response_content_type || 'unknown'}
                  {selected.body_truncated && `（${t('api.truncated')}）`}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>
                      {t('api.respHeaders', '响应头 (Response Headers)')}
                    </div>
                    <div style={boxStyle}>
                      {pretty(selected.response_headers) || t('api.emptyHeaders', '无响应头信息')}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>
                      {t('api.respBody', '响应体 (Response Body)')}
                    </div>
                    <div style={boxStyle}>{pretty(selected.response_body) || t('api.emptyBody')}</div>
                  </div>
                </div>
              </div>

              {selected.jsonpath_samples.length > 0 && (
                <div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>{t('api.jsonPathSamples')}</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 12 }}>
                    {selected.jsonpath_samples.map((s) => (
                      <div key={s.path} style={{ display: 'flex', gap: 8 }}>
                        <span style={{ fontFamily: 'monospace', minWidth: 200 }}>{s.path}</span>
                        <span style={{ color: 'var(--text-muted)' }}>{s.type}</span>
                        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{pretty(s.sample)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {t('api.assetMetaWithoutTimes', { first: selected.first_seen_at, last: selected.last_seen_at })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* HAR 导入弹窗 */}
      <HarImportModal
        isOpen={showHarModal}
        onClose={() => setShowHarModal(false)}
        projectId={currentProjectId}
        onImportSuccess={() => {
          refresh();
        }}
      />
      </div>
    </div>
  );
}
