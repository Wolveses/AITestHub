import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
  Cpu,
  Database,
  Edit3,
  ExternalLink,
  Layers,
  MessageSquareText,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  useConfigStore,
  type AIConfig,
  type AIConfigUpdate,
  type ProviderOut,
  type ProviderPreset,
  type ProviderUpsert,
} from '../store/configStore';
import { useIsMobile } from '@/shared/hooks/useIsMobile';
import { useConfirmStore } from '@/shared/store/confirmStore';
import { errorMessage } from '@/shared/utils/errorMessage';

type SettingsCategory = 'providers' | 'automation' | 'rag' | 'observability';

interface FormSnapshot {
  form: AIConfigUpdate;
  embedSameAsLlm: boolean;
  rerankSameAsLlm: boolean;
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  background: 'var(--bg-card)',
  border: '1px solid var(--border)',
  borderRadius: 6,
  color: 'var(--text-primary)',
  padding: '8px 10px',
  fontFamily: 'inherit',
  fontSize: 13,
};

function buildFormSnapshot(config: AIConfig): FormSnapshot {
  return {
    form: {
      chunk_size: config.chunk_size,
      chunk_overlap: config.chunk_overlap,
      hybrid_recall_k: config.hybrid_recall_k ?? 60,
      top_k: config.top_k,
      min_score: config.min_score,
      rerank_enabled: config.rerank_enabled,
      rerank_fetch_k: config.rerank_fetch_k,
      rerank_provider: config.rerank_provider || 'cross_encoder',
      rerank_base_url: config.rerank_base_url || '',
      rerank_api_key: '',
      rerank_model: config.rerank_model || 'BAAI/bge-reranker-v2-m3',
      history_turns: config.history_turns,
      ocr_enabled: config.ocr_enabled,
      vector_enabled: config.vector_enabled,
      embed_base_url: config.embed_base_url,
      embed_model: config.embed_model,
      embed_api_key: '',
      max_upload_mb: config.max_upload_mb ?? 100,
      langfuse_enabled: config.langfuse_enabled ?? false,
      langfuse_public_key: config.langfuse_public_key ?? '',
      langfuse_secret_key: '',
      langfuse_host: config.langfuse_host || 'http://localhost:3000',
    },
    embedSameAsLlm: !config.embed_base_url && !config.embed_api_key_set,
    rerankSameAsLlm: !config.rerank_base_url && !config.rerank_api_key_set,
  };
}

export function SettingsPanel() {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const { config, loading, saving, loadConfig, updateConfig, testLangfuseConnection } = useConfigStore();

  const [activeCategory, setActiveCategory] = useState<SettingsCategory>('providers');
  const [form, setForm] = useState<AIConfigUpdate>({});
  const [embedSameAsLlm, setEmbedSameAsLlm] = useState(false);
  const [rerankSameAsLlm, setRerankSameAsLlm] = useState(false);
  const [initialized, setInitialized] = useState(false);

  const [langfuseTesting, setLangfuseTesting] = useState(false);
  const [langfuseMsg, setLangfuseMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  // 仅在首次加载完成时从服务端快照初始化表单，避免切换 Provider 或 AI 开关时覆盖未保存编辑
  if (config && !initialized) {
    const snap = buildFormSnapshot(config);
    setInitialized(true);
    setForm(snap.form);
    setEmbedSameAsLlm(snap.embedSameAsLlm);
    setRerankSameAsLlm(snap.rerankSameAsLlm);
  }

  const baseline = useMemo(() => (config ? buildFormSnapshot(config) : null), [config]);

  const isDirty = useMemo(() => {
    if (!baseline) return false;
    if (embedSameAsLlm !== baseline.embedSameAsLlm) return true;
    if (rerankSameAsLlm !== baseline.rerankSameAsLlm) return true;
    const keys = Object.keys(baseline.form) as (keyof AIConfigUpdate)[];
    return keys.some((k) => (form[k] ?? '') !== (baseline.form[k] ?? ''));
  }, [baseline, form, embedSameAsLlm, rerankSameAsLlm]);

  if (loading || !config) {
    return <div style={{ padding: 24, color: 'var(--text-muted)' }}>{t('settings.loadingConfig')}</div>;
  }

  const setField = (k: keyof AIConfigUpdate, v: string | number | boolean) => {
    setMsg(null);
    setForm((prev) => ({ ...prev, [k]: v }));
  };

  const handleReset = () => {
    const snap = buildFormSnapshot(config);
    setForm(snap.form);
    setEmbedSameAsLlm(snap.embedSameAsLlm);
    setRerankSameAsLlm(snap.rerankSameAsLlm);
    setMsg(null);
    setLangfuseMsg(null);
  };

  const handleSave = async () => {
    setMsg(null);
    try {
      const payload: AIConfigUpdate = { ...form };
      if (embedSameAsLlm) {
        // 勾选后显式清空，后端按空值回退到 LLM 的 URL / API Key
        payload.embed_base_url = '';
        payload.embed_api_key = '';
      } else if (!payload.embed_api_key) {
        delete payload.embed_api_key;
      }
      if (rerankSameAsLlm) {
        payload.rerank_base_url = '';
        payload.rerank_api_key = '';
      } else if (!payload.rerank_api_key) {
        delete payload.rerank_api_key;
      }
      if (!payload.langfuse_secret_key) {
        delete payload.langfuse_secret_key;
      }
      await updateConfig(payload);
      const latest = useConfigStore.getState().config;
      if (latest) {
        const snap = buildFormSnapshot(latest);
        setForm(snap.form);
        setEmbedSameAsLlm(snap.embedSameAsLlm);
        setRerankSameAsLlm(snap.rerankSameAsLlm);
      }
      setMsg({ ok: true, text: t('settings.saved') });
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e, t('settings.saveFailed')) });
    }
  };

  const handleTestLangfuse = async () => {
    setLangfuseTesting(true);
    setLangfuseMsg(null);
    try {
      const res = await testLangfuseConnection(
        form.langfuse_host || 'http://localhost:3000',
        form.langfuse_public_key || '',
        form.langfuse_secret_key || '',
      );
      setLangfuseMsg({ ok: res.ok, text: res.message });
    } catch (e) {
      setLangfuseMsg({ ok: false, text: errorMessage(e, t('settings.saveFailed')) });
    } finally {
      setLangfuseTesting(false);
    }
  };

  const activeProvider = config.providers.find((p) => p.id === config.active_provider_id);
  const aiAssistEnabled = config.ai_assist_enabled ?? true;

  const navItems: {
    id: SettingsCategory;
    label: string;
    desc: string;
    icon: typeof Cpu;
    badge?: string;
    badgeTone?: 'active' | 'muted';
  }[] = [
    {
      id: 'providers',
      label: t('settings.categories.providers'),
      desc: t('settings.categories.providersDesc'),
      icon: Cpu,
      badge: activeProvider ? activeProvider.name : `${config.providers.length}`,
      badgeTone: activeProvider ? 'active' : 'muted',
    },
    {
      id: 'automation',
      label: t('settings.categories.automation'),
      desc: t('settings.categories.automationDesc'),
      icon: Bot,
      badge: aiAssistEnabled
        ? t('settings.ragEnabled')
        : t('settings.aiAssistDisabledTag').replace(/^·\s*/, ''),
      badgeTone: aiAssistEnabled ? 'active' : 'muted',
    },
    {
      id: 'rag',
      label: t('settings.categories.rag'),
      desc: t('settings.categories.ragDesc'),
      icon: Database,
      badge: form.vector_enabled ? t('settings.ragEnabled') : t('settings.ragDisabled'),
      badgeTone: form.vector_enabled ? 'active' : 'muted',
    },
    {
      id: 'observability',
      label: t('settings.categories.observability'),
      desc: t('settings.categories.observabilityDesc'),
      icon: Activity,
      badge: form.langfuse_enabled
        ? t('settings.langfuseEnabledTag').replace(/^·\s*/, '')
        : t('settings.langfuseDisabledTag').replace(/^·\s*/, ''),
      badgeTone: form.langfuse_enabled ? 'active' : 'muted',
    },
  ];

  const showSaveBar = activeCategory !== 'providers' || isDirty;

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: isMobile ? 'column' : 'row',
        alignItems: 'flex-start',
        gap: isMobile ? 16 : 24,
        color: 'var(--text-primary)',
      }}
    >
      {/* 左侧分类导航 / 移动端顶部横向选项卡 */}
      <aside
        style={
          isMobile
            ? {
                width: '100%',
                display: 'flex',
                gap: 8,
                overflowX: 'auto',
                paddingBottom: 4,
              }
            : {
                width: 240,
                flexShrink: 0,
                position: 'sticky',
                top: 16,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }
        }
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeCategory === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveCategory(item.id)}
              style={{
                display: 'flex',
                alignItems: isMobile ? 'center' : 'flex-start',
                gap: 10,
                padding: isMobile ? '8px 12px' : '11px 12px',
                borderRadius: 8,
                border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                background: active ? 'color-mix(in srgb, var(--accent) 10%, var(--bg-card))' : 'var(--bg-card)',
                color: 'var(--text-primary)',
                cursor: 'pointer',
                textAlign: 'left',
                flexShrink: 0,
                transition: 'all 0.15s ease',
              }}
            >
              <Icon
                size={16}
                strokeWidth={1.75}
                style={{
                  color: active ? 'var(--accent)' : 'var(--text-secondary)',
                  marginTop: isMobile ? 0 : 2,
                  flexShrink: 0,
                }}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span
                    style={{
                      fontSize: 13,
                      fontWeight: active ? 600 : 500,
                      color: active ? 'var(--accent)' : 'var(--text-primary)',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {item.label}
                  </span>
                  {!isMobile && item.badge && (
                    <span
                      style={{
                        fontSize: 10,
                        padding: '1px 6px',
                        borderRadius: 999,
                        maxWidth: 92,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        color: item.badgeTone === 'active' ? 'var(--accent)' : 'var(--text-muted)',
                        border: `1px solid ${item.badgeTone === 'active' ? 'var(--accent)' : 'var(--border)'}`,
                      }}
                    >
                      {item.badge}
                    </span>
                  )}
                </div>
                {!isMobile && (
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3, lineHeight: 1.4 }}>
                    {item.desc}
                  </div>
                )}
              </div>
            </button>
          );
        })}
      </aside>

      {/* 右侧设置详情工作区 */}
      <div style={{ flex: 1, minWidth: 0, width: '100%', display: 'flex', flexDirection: 'column', gap: 16 }}>
        {activeCategory === 'providers' && <ProviderSection />}

        {activeCategory === 'automation' && (
          <AutomationAndChatSection form={form} setField={setField} isMobile={isMobile} />
        )}

        {activeCategory === 'rag' && (
          <RagSection
            config={config}
            form={form}
            setField={setField}
            embedSameAsLlm={embedSameAsLlm}
            setEmbedSameAsLlm={(v) => {
              setMsg(null);
              setEmbedSameAsLlm(v);
            }}
            rerankSameAsLlm={rerankSameAsLlm}
            setRerankSameAsLlm={(v) => {
              setMsg(null);
              setRerankSameAsLlm(v);
            }}
            isMobile={isMobile}
          />
        )}

        {activeCategory === 'observability' && (
          <ObservabilitySection
            config={config}
            form={form}
            setField={setField}
            langfuseTesting={langfuseTesting}
            langfuseMsg={langfuseMsg}
            onTestLangfuse={handleTestLangfuse}
            isMobile={isMobile}
          />
        )}

        {/* 统一保存操作栏（非 Provider 面板或存在未保存修改时展示） */}
        {showSaveBar && (
          <div
            style={{
              position: 'sticky',
              bottom: 0,
              zIndex: 5,
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              padding: '12px 16px',
              borderRadius: 10,
              border: `1px solid ${isDirty ? 'var(--accent)' : 'var(--border)'}`,
              background: 'var(--bg-card)',
              boxShadow: 'var(--shadow-elevated)',
            }}
          >
            <div style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
              {isDirty ? (
                <span style={{ color: 'var(--warning)', fontWeight: 500 }}>
                  ● {t('settings.unsavedChanges')}
                </span>
              ) : msg ? (
                <span style={{ color: msg.ok ? 'var(--chart-4)' : 'var(--error)', fontWeight: 500 }}>
                  {msg.text}
                </span>
              ) : (
                <span style={{ color: 'var(--text-muted)' }}>{t('settings.saveImmediateHint')}</span>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {isDirty && (
                <button
                  type="button"
                  onClick={handleReset}
                  disabled={saving}
                  style={{
                    background: 'transparent',
                    border: '1px solid var(--border)',
                    color: 'var(--text-secondary)',
                    borderRadius: 6,
                    padding: '7px 14px',
                    cursor: 'pointer',
                    fontSize: 13,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <RotateCcw size={13} strokeWidth={1.6} />
                  {t('settings.resetChanges')}
                </button>
              )}
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                style={{
                  background: 'var(--accent)',
                  color: 'var(--bg-base)',
                  border: 'none',
                  borderRadius: 6,
                  padding: '7px 18px',
                  cursor: saving ? 'wait' : 'pointer',
                  fontSize: 13,
                  fontWeight: 600,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <Save size={14} strokeWidth={1.75} />
                {saving ? t('settings.saving') : t('settings.saveSettings')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ===== 1. 模型服务 Provider 管理 =====
function ProviderSection() {
  const { t } = useTranslation();
  const confirm = useConfirmStore((s) => s.confirm);
  const {
    config,
    presets,
    loadPresets,
    upsertProvider,
    deleteProvider,
    activateProvider,
    testConnection,
    saving,
  } = useConfigStore();
  const [editing, setEditing] = useState<ProviderOut | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    loadPresets();
  }, [loadPresets]);

  return (
    <SettingsCard
      icon={<Cpu size={16} strokeWidth={1.75} style={{ color: 'var(--accent)' }} />}
      title={t('settings.modelProvider')}
      description={t('settings.providerHint')}
      action={
        <button
          type="button"
          onClick={() => {
            setAdding(true);
            setEditing(null);
          }}
          style={{
            background: 'var(--accent)',
            border: 'none',
            color: 'var(--bg-base)',
            borderRadius: 6,
            padding: '6px 12px',
            cursor: 'pointer',
            fontSize: 12,
            fontWeight: 600,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
          }}
        >
          <Plus size={14} strokeWidth={2} /> {t('settings.addProvider')}
        </button>
      }
    >
      {(config?.providers || []).length === 0 && !adding && (
        <div
          style={{
            padding: 24,
            border: '1px dashed var(--border)',
            borderRadius: 8,
            textAlign: 'center',
            color: 'var(--text-muted)',
            fontSize: 13,
          }}
        >
          {t('settings.noProvider')}
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {(config?.providers || []).map((p) => (
          <ProviderCard
            key={p.id}
            provider={p}
            isActive={p.id === config?.active_provider_id}
            onActivate={() => activateProvider(p.id)}
            onEdit={() => {
              setEditing(p);
              setAdding(false);
            }}
            onDelete={() => {
              confirm({
                title: t('dialogs.confirmDelete', '确认删除'),
                message: t('settings.confirmDeleteProvider', { name: p.name }),
                variant: 'danger',
                onConfirm: async () => {
                  try {
                    await deleteProvider(p.id);
                  } catch (e) {
                    alert(errorMessage(e));
                  }
                },
              });
            }}
          />
        ))}
      </div>

      {(adding || editing) && (
        <ProviderEditor
          key={editing ? editing.id : 'new'}
          provider={editing}
          presets={presets}
          saving={saving}
          onSave={async (body) => {
            try {
              await upsertProvider(editing ? editing.id : 'new', body);
              setAdding(false);
              setEditing(null);
            } catch (e) {
              alert(errorMessage(e));
            }
          }}
          onCancel={() => {
            setAdding(false);
            setEditing(null);
          }}
          onTest={testConnection}
        />
      )}
    </SettingsCard>
  );
}

function ProviderCard({
  provider,
  isActive,
  onActivate,
  onEdit,
  onDelete,
}: {
  provider: ProviderOut;
  isActive: boolean;
  onActivate: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      style={{
        border: `1px solid ${isActive ? 'var(--accent)' : 'var(--border)'}`,
        background: isActive ? 'color-mix(in srgb, var(--accent) 6%, var(--bg-card))' : 'var(--bg-card)',
        borderRadius: 8,
        padding: '12px 14px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 14 }}>{provider.name}</strong>
          {isActive && <StatusBadge active label={t('settings.currentActive')} />}
          {!provider.api_key_set && <StatusBadge tone="error" label={t('settings.noApiKey')} />}
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          {!isActive && (
            <button
              type="button"
              onClick={onActivate}
              title={t('settings.activateProvider')}
              style={btnStyle('var(--accent)', 'var(--bg-base)')}
            >
              <Check size={12} strokeWidth={2} /> {t('settings.activate')}
            </button>
          )}
          <button
            type="button"
            onClick={onEdit}
            title={t('settings.editTitle')}
            style={btnStyle('transparent', 'var(--text-secondary)', '1px solid var(--border)')}
          >
            <Edit3 size={12} strokeWidth={1.5} />
          </button>
          {!isActive && (
            <button
              type="button"
              onClick={onDelete}
              title={t('settings.deleteTitle')}
              style={btnStyle('transparent', 'var(--error)', '1px solid var(--border)')}
            >
              <Trash2 size={12} strokeWidth={1.5} />
            </button>
          )}
        </div>
      </div>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: '4px 16px',
          fontSize: 12,
          color: 'var(--text-muted)',
        }}
      >
        <div>
          {t('settings.providerModel')}：<span style={{ color: 'var(--text-secondary)' }}>{provider.chat_model || '—'}</span>
        </div>
        <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {t('settings.providerEndpoint')}：<span style={{ color: 'var(--text-secondary)' }}>{provider.base_url}</span>
        </div>
        {provider.vision_model && (
          <div>
            {t('settings.providerVision')}：<span style={{ color: 'var(--text-secondary)' }}>{provider.vision_model}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function ProviderEditor({
  provider,
  presets,
  saving,
  onSave,
  onCancel,
  onTest,
}: {
  provider: ProviderOut | null;
  presets: ProviderPreset[];
  saving: boolean;
  onSave: (body: ProviderUpsert) => void;
  onCancel: () => void;
  onTest: (baseUrl: string, apiKey: string, model: string, providerId?: string) => Promise<{ ok: boolean; message: string }>;
}) {
  const [name, setName] = useState(provider?.name || '');
  const [baseUrl, setBaseUrl] = useState(provider?.base_url || '');
  const [apiKey, setApiKey] = useState('');
  const [chatModel, setChatModel] = useState(provider?.chat_model || '');
  const [visionModel, setVisionModel] = useState(provider?.vision_model || '');
  const [modelOpen, setModelOpen] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const { t } = useTranslation();

  const matchedPreset = presets.find((s) => s.base_url === baseUrl);
  const modelOptions = matchedPreset?.models || [];

  const handlePresetPick = (p: ProviderPreset) => {
    setName(name || p.name);
    setBaseUrl(p.base_url);
    if (!chatModel && p.models.length > 0) setChatModel(p.models[0]);
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const r = await onTest(baseUrl, apiKey.trim(), chatModel, provider?.id);
      setTestResult(r);
    } catch (e) {
      setTestResult({ ok: false, message: errorMessage(e) });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = () => {
    if (!name.trim()) {
      alert(t('settings.fillName'));
      return;
    }
    if (!baseUrl.trim()) {
      alert(t('settings.fillBaseUrl'));
      return;
    }
    if (!chatModel.trim()) {
      alert(t('settings.fillChatModel'));
      return;
    }
    onSave({
      name: name.trim(),
      base_url: baseUrl.trim(),
      api_key: apiKey.trim() || undefined,
      chat_model: chatModel.trim(),
      vision_model: visionModel.trim(),
    });
  };

  return (
    <div
      style={{
        marginTop: 14,
        border: '1px solid var(--accent)',
        borderRadius: 8,
        padding: 16,
        background: 'var(--bg-base)',
      }}
    >
      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 10 }}>
        {provider ? t('settings.editProvider') : t('settings.newProvider')}
      </div>

      {/* 预设快捷填充 */}
      {presets.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
          {presets.map((p) => (
            <button
              key={p.name}
              type="button"
              onClick={() => handlePresetPick(p)}
              style={{
                background: baseUrl === p.base_url ? 'color-mix(in srgb, var(--accent) 14%, transparent)' : 'var(--bg-card)',
                border: baseUrl === p.base_url ? '1px solid var(--accent)' : '1px solid var(--border)',
                color: baseUrl === p.base_url ? 'var(--accent)' : 'var(--text-secondary)',
                padding: '4px 10px',
                borderRadius: 999,
                cursor: 'pointer',
                fontSize: 11,
              }}
            >
              {p.name}
            </button>
          ))}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
        <Field label={t('settings.fieldName')}>
          <input
            style={inputStyle}
            value={name}
            autoComplete="off"
            placeholder={t('settings.namePlaceholder')}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label="Base URL">
          <input
            style={inputStyle}
            value={baseUrl}
            autoComplete="off"
            placeholder="https://api.openai.com/v1"
            onChange={(e) => setBaseUrl(e.target.value)}
          />
        </Field>
        <Field label={t('settings.apiKey')}>
          <input
            style={inputStyle}
            type="password"
            autoComplete="new-password"
            value={apiKey}
            placeholder={provider?.api_key_set ? t('settings.apiKeySet') : t('settings.apiKeyPlaceholder')}
            onChange={(e) => setApiKey(e.target.value)}
          />
        </Field>
        <Field label={t('settings.chatModel')}>
          <div style={{ position: 'relative' }}>
            <input
              style={{ ...inputStyle, paddingRight: modelOptions.length > 0 ? 28 : 10 }}
              value={chatModel}
              placeholder={t('settings.chatModelPlaceholder')}
              onChange={(e) => setChatModel(e.target.value)}
              onFocus={() => setModelOpen(true)}
              onBlur={() => setTimeout(() => setModelOpen(false), 150)}
            />
            {modelOptions.length > 0 && (
              <button
                type="button"
                onClick={() => setModelOpen((v) => !v)}
                style={{
                  position: 'absolute',
                  right: 4,
                  top: 6,
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  color: 'var(--text-muted)',
                  padding: 4,
                }}
              >
                <ChevronDown size={13} />
              </button>
            )}
            {modelOpen && modelOptions.length > 0 && (
              <div
                style={{
                  position: 'absolute',
                  top: '100%',
                  left: 0,
                  right: 0,
                  zIndex: 10,
                  marginTop: 2,
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-strong)',
                  borderRadius: 6,
                  maxHeight: 160,
                  overflow: 'auto',
                  boxShadow: 'var(--shadow-elevated)',
                }}
              >
                {modelOptions.map((m) => (
                  <div
                    key={m}
                    onMouseDown={() => {
                      setChatModel(m);
                      setModelOpen(false);
                    }}
                    style={{ padding: '7px 10px', fontSize: 12, cursor: 'pointer', color: 'var(--text-secondary)' }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--surface-hover)')}
                    onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                  >
                    {m}
                  </div>
                ))}
              </div>
            )}
          </div>
        </Field>
        <Field label={t('settings.visionModel')}>
          <input
            style={inputStyle}
            value={visionModel}
            placeholder={t('settings.visionModelPlaceholder')}
            onChange={(e) => setVisionModel(e.target.value)}
          />
        </Field>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 14 }}>
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          style={{
            background: 'var(--accent)',
            color: 'var(--bg-base)',
            border: 'none',
            borderRadius: 6,
            padding: '6px 16px',
            cursor: saving ? 'wait' : 'pointer',
            fontSize: 12,
            fontWeight: 600,
          }}
        >
          {saving ? t('settings.saving') : t('settings.save')}
        </button>
        <button
          type="button"
          onClick={handleTest}
          disabled={testing || !baseUrl || !chatModel}
          style={{
            background: 'none',
            border: '1px solid var(--border)',
            color: 'var(--text-secondary)',
            borderRadius: 6,
            padding: '6px 12px',
            cursor: testing ? 'wait' : 'pointer',
            fontSize: 12,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
          }}
        >
          <Zap size={12} strokeWidth={1.5} /> {testing ? t('settings.testing') : t('settings.testConnection')}
        </button>
        <button
          type="button"
          onClick={onCancel}
          style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: 12 }}
        >
          {t('common.cancel')}
        </button>
        {testResult && (
          <span style={{ fontSize: 12, color: testResult.ok ? 'var(--chart-4)' : 'var(--error)' }}>
            {testResult.ok ? '✓ ' : '✗ '}
            {testResult.message}
          </span>
        )}
      </div>
    </div>
  );
}

// ===== 2. 自动化与对话 =====
function AutomationAndChatSection({
  form,
  setField,
  isMobile,
}: {
  form: AIConfigUpdate;
  setField: (k: keyof AIConfigUpdate, v: string | number | boolean) => void;
  isMobile: boolean;
}) {
  const { t } = useTranslation();
  const { config, saving, updateConfig } = useConfigStore();
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const enabled = config?.ai_assist_enabled ?? true;

  const handleToggle = async (next: boolean) => {
    setStatusMsg(null);
    try {
      await updateConfig({ ai_assist_enabled: next });
      setStatusMsg({
        ok: true,
        text: next ? t('settings.aiAssistUpdatedOn') : t('settings.aiAssistUpdatedOff'),
      });
    } catch (e) {
      setStatusMsg({ ok: false, text: errorMessage(e, t('settings.saveFailed')) });
    }
  };

  return (
    <>
      <SettingsCard
        icon={<Bot size={16} strokeWidth={1.75} style={{ color: enabled ? 'var(--accent)' : 'var(--text-muted)' }} />}
        title={t('settings.aiAssistTitle')}
        description={t('settings.aiAssistScopeHint')}
        badge={
          <StatusBadge
            active={enabled}
            label={
              enabled
                ? t('settings.aiAssistEnabledTag').replace(/^·\s*/, '')
                : t('settings.aiAssistDisabledTag').replace(/^·\s*/, '')
            }
          />
        }
      >
        <ToggleRow
          checked={enabled}
          disabled={saving}
          onChange={handleToggle}
          label={t('settings.aiAssistToggleLabel')}
        />
        {statusMsg && (
          <div style={{ marginTop: 8, fontSize: 12, color: statusMsg.ok ? 'var(--chart-4)' : 'var(--error)' }}>
            {statusMsg.text}
          </div>
        )}
      </SettingsCard>

      <SettingsCard
        icon={<MessageSquareText size={16} strokeWidth={1.75} style={{ color: 'var(--accent)' }} />}
        title={t('settings.sections.chatAndOcr')}
        description={t('settings.sections.chatAndOcrDesc')}
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr',
            gap: 16,
            alignItems: 'start',
          }}
        >
          <Field label={t('settings.historyTurns')} hint={t('settings.historyTurnsHint')}>
            <NumInput value={form.history_turns} onChange={(v) => setField('history_turns', v)} />
          </Field>

          <Field label={t('settings.imageOcr')}>
            <ToggleRow
              checked={form.ocr_enabled ?? false}
              onChange={(checked) => setField('ocr_enabled', checked)}
              label={t('settings.ocrEnabled')}
              hint={t('settings.ocrHint')}
            />
          </Field>
        </div>
      </SettingsCard>
    </>
  );
}

// ===== 3. 知识库检索 (RAG) =====
function RagSection({
  config,
  form,
  setField,
  embedSameAsLlm,
  setEmbedSameAsLlm,
  rerankSameAsLlm,
  setRerankSameAsLlm,
  isMobile,
}: {
  config: AIConfig;
  form: AIConfigUpdate;
  setField: (k: keyof AIConfigUpdate, v: string | number | boolean) => void;
  embedSameAsLlm: boolean;
  setEmbedSameAsLlm: (v: boolean) => void;
  rerankSameAsLlm: boolean;
  setRerankSameAsLlm: (v: boolean) => void;
  isMobile: boolean;
}) {
  const { t } = useTranslation();
  const vectorEnabled = form.vector_enabled ?? false;
  const rerankEnabled = form.rerank_enabled ?? false;

  return (
    <>
      {/* 3.0 向量检索总开关 */}
      <SettingsCard
        icon={<Database size={16} strokeWidth={1.75} style={{ color: vectorEnabled ? 'var(--accent)' : 'var(--text-muted)' }} />}
        title={t('settings.vectorRetrieval')}
        description={t('settings.sections.ragSwitchDesc')}
        badge={
          <StatusBadge
            active={vectorEnabled}
            label={vectorEnabled ? t('settings.ragEnabled') : t('settings.ragDisabled')}
          />
        }
      >
        <ToggleRow
          checked={vectorEnabled}
          onChange={(checked) => setField('vector_enabled', checked)}
          label={t('settings.enableVector')}
          hint={`${t('settings.enableVectorHint')}。${t('settings.ragHint')}`}
        />
      </SettingsCard>

      {/* 3.1 Embedding 向量模型 */}
      <SettingsCard
        icon={<Layers size={16} strokeWidth={1.75} style={{ color: 'var(--accent)' }} />}
        title={t('settings.sections.ragEmbedTitle')}
        description={t('settings.sections.ragEmbedDesc')}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <ToggleRow
            checked={embedSameAsLlm}
            onChange={setEmbedSameAsLlm}
            label={t('settings.sameAsLlm')}
            hint={t('settings.sameAsLlmHint')}
          />

          {!embedSameAsLlm && (
            <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 12 }}>
              <Field label={t('settings.embedEndpoint')}>
                <input
                  style={inputStyle}
                  value={form.embed_base_url ?? ''}
                  autoComplete="off"
                  placeholder={t('settings.embedEndpointPlaceholder')}
                  onChange={(e) => setField('embed_base_url', e.target.value)}
                />
              </Field>
              <Field label={t('settings.embedApiKey')}>
                <input
                  style={inputStyle}
                  type="password"
                  autoComplete="new-password"
                  value={form.embed_api_key ?? ''}
                  placeholder={config.embed_api_key_set ? t('settings.apiKeySet') : t('settings.embedApiKeyPlaceholder')}
                  onChange={(e) => setField('embed_api_key', e.target.value)}
                />
              </Field>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 12 }}>
            <Field label={t('settings.vectorModel')}>
              <input
                style={inputStyle}
                value={form.embed_model ?? ''}
                onChange={(e) => setField('embed_model', e.target.value)}
              />
            </Field>
            <Field
              label={t('settings.vectorDim')}
              hint={
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <AlertTriangle size={12} strokeWidth={1.5} />
                  {t('settings.vectorDimHint')}（{t('settings.vectorDimTitle')}）
                </span>
              }
            >
              <input
                style={{ ...inputStyle, color: 'var(--text-muted)', cursor: 'not-allowed' }}
                value={config.embed_dim}
                disabled
                title={t('settings.vectorDimTitle')}
              />
            </Field>
          </div>
        </div>
      </SettingsCard>

      {/* 3.2 文档切片与上传 */}
      <SettingsCard
        icon={<Layers size={16} strokeWidth={1.75} style={{ color: 'var(--accent)' }} />}
        title={t('settings.sections.ragChunkTitle')}
        description={t('settings.sections.ragChunkDesc')}
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: isMobile ? '1fr' : 'repeat(3, minmax(0, 1fr))',
            gap: 12,
          }}
        >
          <Field label={t('settings.chunkSize')}>
            <NumInput value={form.chunk_size} onChange={(v) => setField('chunk_size', v)} />
          </Field>
          <Field label={t('settings.chunkOverlap')}>
            <NumInput value={form.chunk_overlap} onChange={(v) => setField('chunk_overlap', v)} />
          </Field>
          <Field label={t('settings.maxUploadMb')}>
            <NumInput value={form.max_upload_mb} onChange={(v) => setField('max_upload_mb', v)} />
          </Field>
        </div>
      </SettingsCard>

      {/* 3.3 检索召回与重排 */}
      <SettingsCard
        icon={<Search size={16} strokeWidth={1.75} style={{ color: 'var(--accent)' }} />}
        title={t('settings.sections.ragRecallTitle')}
        description={t('settings.sections.ragRecallDesc')}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: isMobile ? '1fr' : 'repeat(3, minmax(0, 1fr))',
              gap: 12,
            }}
          >
            <Field
              label={t('settings.hybridRecallK')}
              hint={`${t('settings.hybridRecallKHint')} (${Math.floor((form.hybrid_recall_k ?? 60) / 2)})`}
            >
              <NumInput
                value={form.hybrid_recall_k}
                onChange={(v) => {
                  const num = v ?? 60;
                  setField('hybrid_recall_k', num % 2 === 0 ? num : num + 1);
                }}
              />
            </Field>
            <Field label={t('settings.topK')}>
              <NumInput value={form.top_k} onChange={(v) => setField('top_k', v)} />
            </Field>
            <Field label={t('settings.relevanceThreshold')}>
              <input
                style={inputStyle}
                type="number"
                step="0.05"
                value={Number.isNaN(form.min_score) ? '' : (form.min_score ?? '')}
                onChange={(e) => {
                  const parsed = parseFloat(e.target.value);
                  setField('min_score', Number.isNaN(parsed) ? 0 : parsed);
                }}
              />
            </Field>
          </div>

          <div style={{ borderTop: '1px solid var(--border)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <ToggleRow
              checked={rerankEnabled}
              onChange={(checked) => setField('rerank_enabled', checked)}
              label={`${t('settings.rerankMethod')} · ${t('settings.rerankHint')}`}
            />

            {rerankEnabled && (
              <div
                style={{
                  padding: 14,
                  borderRadius: 8,
                  background: 'var(--bg-base)',
                  border: '1px solid var(--border)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }}
              >
                <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 12, alignItems: 'end' }}>
                  <Field label={t('settings.rerankMethod')}>
                    <div style={{ display: 'flex', gap: 8 }}>
                      {(['cross_encoder', 'llm'] as const).map((mode) => {
                        const checked =
                          mode === 'cross_encoder'
                            ? form.rerank_provider === 'cross_encoder' || !form.rerank_provider
                            : form.rerank_provider === 'llm';
                        return (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => setField('rerank_provider', mode)}
                            style={{
                              flex: 1,
                              padding: '7px 10px',
                              borderRadius: 6,
                              border: `1px solid ${checked ? 'var(--accent)' : 'var(--border)'}`,
                              background: checked ? 'color-mix(in srgb, var(--accent) 12%, var(--bg-card))' : 'var(--bg-card)',
                              color: checked ? 'var(--accent)' : 'var(--text-secondary)',
                              fontSize: 12,
                              fontWeight: checked ? 600 : 400,
                              cursor: 'pointer',
                            }}
                          >
                            {mode === 'cross_encoder' ? t('settings.rerankModeCrossEncoder') : t('settings.rerankModeLLM')}
                          </button>
                        );
                      })}
                    </div>
                  </Field>

                  <Field label={t('settings.rerankCandidates')}>
                    <NumInput value={form.rerank_fetch_k} onChange={(v) => setField('rerank_fetch_k', v)} />
                  </Field>
                </div>

                {(form.rerank_provider === 'cross_encoder' || !form.rerank_provider) && (
                  <>
                    <ToggleRow
                      checked={rerankSameAsLlm}
                      onChange={setRerankSameAsLlm}
                      label={t('settings.sameAsLlm')}
                      hint={t('settings.sameAsLlmHint')}
                    />

                    {!rerankSameAsLlm && (
                      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 12 }}>
                        <Field label={t('settings.rerankBaseUrl')}>
                          <input
                            style={inputStyle}
                            type="text"
                            autoComplete="off"
                            placeholder={t('settings.rerankBaseUrlPlaceholder')}
                            value={form.rerank_base_url ?? ''}
                            onChange={(e) => setField('rerank_base_url', e.target.value)}
                          />
                        </Field>
                        <Field label={t('settings.rerankApiKey')}>
                          <input
                            style={inputStyle}
                            type="password"
                            autoComplete="new-password"
                            placeholder={config.rerank_api_key_set ? '••••••••' : t('settings.rerankApiKeyPlaceholder')}
                            value={form.rerank_api_key ?? ''}
                            onChange={(e) => setField('rerank_api_key', e.target.value)}
                          />
                        </Field>
                      </div>
                    )}

                    <Field label={t('settings.rerankModel')}>
                      <input
                        style={inputStyle}
                        type="text"
                        placeholder={t('settings.rerankModelPlaceholder')}
                        value={form.rerank_model ?? ''}
                        onChange={(e) => setField('rerank_model', e.target.value)}
                      />
                    </Field>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </SettingsCard>
    </>
  );
}

// ===== 4. 可观测性 (Langfuse) =====
function ObservabilitySection({
  config,
  form,
  setField,
  langfuseTesting,
  langfuseMsg,
  onTestLangfuse,
  isMobile,
}: {
  config: AIConfig;
  form: AIConfigUpdate;
  setField: (k: keyof AIConfigUpdate, v: string | number | boolean) => void;
  langfuseTesting: boolean;
  langfuseMsg: { ok: boolean; text: string } | null;
  onTestLangfuse: () => void;
  isMobile: boolean;
}) {
  const { t } = useTranslation();
  const enabled = form.langfuse_enabled ?? false;

  return (
    <SettingsCard
      icon={<Activity size={16} strokeWidth={1.75} style={{ color: enabled ? 'var(--accent)' : 'var(--text-muted)' }} />}
      title={t('settings.langfuseTitle')}
      description={t('settings.langfuseHint')}
      badge={
        <StatusBadge
          active={enabled}
          label={
            enabled
              ? t('settings.langfuseEnabledTag').replace(/^·\s*/, '')
              : t('settings.langfuseDisabledTag').replace(/^·\s*/, '')
          }
        />
      }
      action={
        form.langfuse_host ? (
          <a
            href={form.langfuse_host}
            target="_blank"
            rel="noreferrer"
            style={{
              fontSize: 12,
              color: 'var(--accent)',
              textDecoration: 'none',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              border: '1px solid var(--border)',
              borderRadius: 6,
              padding: '5px 10px',
            }}
          >
            {t('settings.openLangfuseConsole').replace(/\s*↗$/, '')}
            <ExternalLink size={12} strokeWidth={1.6} />
          </a>
        ) : undefined
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <ToggleRow
          checked={enabled}
          onChange={(checked) => setField('langfuse_enabled', checked)}
          label={t('settings.enableLangfuse')}
          hint={t('settings.enableLangfuseHint')}
        />

        <div style={{ borderTop: '1px solid var(--border)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
              {t('settings.sections.langfuseConnTitle')}
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
              {t('settings.sections.langfuseConnDesc')}
            </div>
          </div>

          <Field label={t('settings.langfuseHost')}>
            <input
              style={inputStyle}
              value={form.langfuse_host ?? ''}
              autoComplete="off"
              placeholder={t('settings.langfuseHostPlaceholder')}
              onChange={(e) => setField('langfuse_host', e.target.value)}
            />
          </Field>

          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 12 }}>
            <Field label={t('settings.langfusePublicKey')}>
              <input
                style={inputStyle}
                value={form.langfuse_public_key ?? ''}
                autoComplete="off"
                placeholder={t('settings.langfusePublicKeyPlaceholder')}
                onChange={(e) => setField('langfuse_public_key', e.target.value)}
              />
            </Field>
            <Field label={t('settings.langfuseSecretKey')}>
              <input
                style={inputStyle}
                type="password"
                autoComplete="new-password"
                value={form.langfuse_secret_key ?? ''}
                placeholder={config.langfuse_secret_key_set ? t('settings.apiKeySet') : t('settings.langfuseSecretKeyPlaceholder')}
                onChange={(e) => setField('langfuse_secret_key', e.target.value)}
              />
            </Field>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
            <button
              type="button"
              onClick={onTestLangfuse}
              disabled={langfuseTesting}
              style={{
                background: 'none',
                border: '1px solid var(--border)',
                color: 'var(--text-secondary)',
                borderRadius: 6,
                padding: '6px 12px',
                cursor: langfuseTesting ? 'wait' : 'pointer',
                fontSize: 12,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
              }}
            >
              <Zap size={12} strokeWidth={1.5} />
              {langfuseTesting ? t('settings.testing') : t('settings.testConnection')}
            </button>
            {langfuseMsg && (
              <span style={{ fontSize: 12, color: langfuseMsg.ok ? 'var(--chart-4)' : 'var(--error)' }}>
                {langfuseMsg.text}
              </span>
            )}
          </div>
        </div>
      </div>
    </SettingsCard>
  );
}

// ===== 通用基础 UI 原语 =====
function SettingsCard({
  icon,
  title,
  description,
  badge,
  action,
  children,
}: {
  icon: ReactNode;
  title: string;
  description?: string;
  badge?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      style={{
        background: 'var(--bg-base)',
        border: '1px solid var(--border)',
        borderRadius: 10,
        padding: 20,
      }}
    >
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: 12,
          marginBottom: 16,
        }}
      >
        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {icon}
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: 'var(--text-primary)' }}>{title}</h3>
            {badge}
          </div>
          {description && (
            <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.5 }}>
              {description}
            </p>
          )}
        </div>
        {action && <div style={{ flexShrink: 0 }}>{action}</div>}
      </div>
      {children}
    </section>
  );
}

function StatusBadge({
  active,
  tone,
  label,
}: {
  active?: boolean;
  tone?: 'error' | 'muted';
  label: string;
}) {
  const color =
    tone === 'error' ? 'var(--error)' : active ? 'var(--accent)' : 'var(--text-muted)';
  return (
    <span
      style={{
        fontSize: 11,
        fontWeight: 500,
        color,
        border: `1px solid ${color}`,
        borderRadius: 999,
        padding: '1px 8px',
        whiteSpace: 'nowrap',
      }}
    >
      {label}
    </span>
  );
}

function ToggleRow({
  checked,
  disabled,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  hint?: string;
}) {
  return (
    <label
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 10,
        padding: '10px 12px',
        background: 'var(--bg-card)',
        border: `1px solid ${checked ? 'color-mix(in srgb, var(--accent) 45%, var(--border))' : 'var(--border)'}`,
        borderRadius: 8,
        cursor: disabled ? 'wait' : 'pointer',
      }}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        style={{ marginTop: 3, flexShrink: 0 }}
      />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, color: 'var(--text-primary)', fontWeight: 500, lineHeight: 1.4 }}>{label}</div>
        {hint && (
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3, lineHeight: 1.45 }}>{hint}</div>
        )}
      </div>
    </label>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
      <label style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-secondary)' }}>{label}</label>
      {children}
      {hint && <div style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.4 }}>{hint}</div>}
    </div>
  );
}

function NumInput({ value, onChange }: { value: number | undefined; onChange: (v: number) => void }) {
  return (
    <input
      style={inputStyle}
      type="number"
      value={value ?? ''}
      onChange={(e) => onChange(parseInt(e.target.value, 10) || 0)}
    />
  );
}

function btnStyle(bg: string, color: string, border?: string): React.CSSProperties {
  return {
    background: bg,
    color,
    border: border || 'none',
    borderRadius: 5,
    padding: '4px 9px',
    cursor: 'pointer',
    fontSize: 11,
    fontWeight: 500,
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
  };
}
