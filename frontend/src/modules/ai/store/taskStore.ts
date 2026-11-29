import { create } from 'zustand';
import { toast } from 'sonner';
import { parseLLMError } from './llmErrors';
import type { Citation, Conversation } from './conversationStore';

export interface PlanStep {
  skill: string;
  desc: string;
  params: Record<string, unknown>;
}

export interface Strategy {
  id: string;
  label: string;
  description: string;
  plan: PlanStep[];
}

export interface TaskData {
  id: number;
  intent: string;
  plan: PlanStep[];
  status: string;
  current_step: number;
  total_steps: number;
  result: Record<string, unknown>;
  error: string | null;
  context: { summary?: string; scope?: string[]; document_ids?: number[] };
  strategies: Strategy[];
  selected_strategy: string | null;
  uploaded_files: string[];
  conversation_id: number | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}

/** Agent 处理阶段（用于显示细化进度） */
export type AgentPhase = 'idle' | 'uploading' | 'understanding' | 'strategizing' | 'executing' | 'done' | 'error';

export interface AgentMessage {
  role: 'user' | 'agent';
  content?: string;
  files?: string[];
  card?: 'understand' | 'strategies' | 'progress' | 'result' | 'chat'
       | 'test_points'      // 审阅面板阶段1
       | 'case_review';     // 审阅面板阶段3
  thinking?: string;                   // 对话模式的思考过程（落定后存）
  taskId?: number;
  citations?: Citation[];              // 知识库引用资料
}

/** 审阅面板中的单条用例 */
export interface ReviewCase {
  id: number
  title: string
  type: string
  priority: string
  test_design: string
  status: string
  preconditions?: string
  description?: string
  content: Record<string, unknown>
  source?: string
  batch_id?: string
  task_id?: number
  version_id?: number | null
}

/** 单个 Task 的用例审阅状态 */
export interface ReviewState {
  caseIds: number[]
  cases: ReviewCase[]
  selectedIds: Set<number>
  editingId: number | null
  targetVersionId: number | null
  syncStatus: 'idle' | 'confirming' | 'syncing' | 'done'
  batchId: string | null
  loaded: boolean    // batch 是否已请求加载完毕（区分"加载中"与"空批次"）
  loadError: string | null
}

/** ReAct Agent 的决策类型 */
export type Decision = 'continue' | 'retry' | 'fix' | 'abort'

/** 单条 trace 记录：一次 action/observation/reflection 循环 */
export interface TraceEntry {
  step_index: number
  iteration: number
  action: { skill: string; desc: string; params?: Record<string, unknown> }
  observation: Record<string, unknown>
  reflection: { thought: string; decision: Decision; reasoning: string; confidence: number } | null
  decision: Decision
}

/** 任务中止时的根因分析结果 */
export interface TaskRca {
  step_index: number
  reason: string
  rca: Record<string, unknown>
  trace: TraceEntry[]
}

export type WorkMode = 'chat' | 'task';

export interface BatchProgress {
  current: number;
  total: number;
  generated: number;
  failed: number;
  currentSummary?: string;
  stage?: 'generating' | 'validating';
}

interface TaskState {
  workMode: WorkMode;                  // 工作模式：chat（纯对话） | task（测试任务）
  chatConversationId: number | null;   // 对话模式关联的会话ID
  messagesByTask: Record<number, AgentMessage[]>;  // 按 taskId 分桶的消息缓存
  messages: AgentMessage[];
  currentTask: TaskData | null;
  tasks: TaskData[];                   // Task 历史列表（侧边栏渲染）
  pendingFiles: File[];                // 待发送的文件（先暂存，发送时才上传）
  pendingFileNames: string[];
  stepLogs: { step_index: number; type: string; skill?: string; desc?: string; result?: Record<string, unknown>; error?: string; current?: number; total?: number }[];
  phase: AgentPhase;                   // 当前 Agent 处理阶段
  phaseMessage: string;                // 阶段提示文案
  batchProgress: BatchProgress | null; // 批量生成用例时的细粒度进度
  selectedStrategy: string | null;
  streamingThinking: string | null;    // 流式思考过程缓冲（reasoning token）
  streamingMessage: string | null;     // 流式对话回复缓冲（content token）
  thinkingLevel: 'off' | 'low' | 'medium' | 'high';  // 当前思考级别
  kbMode: 'off' | 'auto' | 'manual';   // KB模式：关闭/自动向量/手动选文档
  selectedDocIds: number[];             // 手动档选中的文档ID
  abortCtrl: AbortController | null;   // 流式中断控制
  review: Record<number, ReviewState>; // taskId -> 该任务的用例审阅状态
  trace: Record<number, Record<number, TraceEntry[]>>;  // taskId -> stepIndex -> entries
  rca: Record<number, TaskRca | null>;  // taskId -> rca

  conversations: Conversation[];       // 会话列表（包含对话会话）
  loadConversations: () => Promise<void>; // 加载会话列表
  selectConversation: (id: number) => Promise<void>; // 切换历史会话
  deleteConversation: (id: number) => Promise<void>; // 删除历史会话
  loadAllHistory: () => Promise<void>; // 同时刷新 tasks 和 conversations

  // Actions
  setWorkMode: (mode: WorkMode) => void;
  addPendingFiles: (files: File[]) => void;
  removePendingFile: (index: number) => void;
  setThinkingLevel: (level: 'off' | 'low' | 'medium' | 'high') => void;
  setKbMode: (mode: 'off' | 'auto' | 'manual') => void;
  setSelectedDocIds: (ids: number[]) => void;
  sendIntent: (text: string) => Promise<void>;
  _sendChat: (text: string, uploadedFiles: { filename: string; content: string }[], projectId: number | null, thinkingLevel: string, useKb: boolean, documentIds?: number[]) => Promise<void>;  // 对话模式管道
  _sendTask: (text: string, uploadedFiles: { filename: string; content: string }[], projectId: number | null, versionId: number | null, thinkingLevel: string, useKb: boolean, documentIds?: number[], conversationId?: number, kbMode?: string, manualDocIds?: number[]) => Promise<void>;  // 任务模式管道

  _sendIntentSync: (intent: string, uploadedFiles: { filename: string; content: string }[], projectId: number | null, versionId: number | null, documentIds?: number[], conversationId?: number) => Promise<void>;
  stopStreaming: () => void;           // 中断流式
  selectStrategy: (strategyId: string) => Promise<void>;
  selectTask: (id: number) => Promise<void>;    // 加载历史 Task 到工作台（从后端加载持久化消息）
  loadTasks: () => Promise<void>;      // 加载 Task 历史列表
  deleteTask: (id: number) => Promise<void>;
  resetConversation: () => void;
  streamTask: (taskId: number) => Promise<void>;  // SSE 流式监听

  // 两阶段生成闭环
  supplementPoints: (taskId: number, supplementText: string, existingPoints: Record<string, unknown>[]) => Promise<{
    added: Record<string, unknown>[];
    test_points: Record<string, unknown>[];
    added_count: number;
    total: number;
  } | null>;
  generateBatch: (taskId: number, testPoints: Record<string, unknown>[], projectId?: number | null, versionId?: number | null) => Promise<void>;

  // 用例审阅面板相关 actions
  loadBatchCases: (taskId: number, batchId: string) => Promise<void>;
  toggleSelect: (taskId: number, caseId: number) => void;
  toggleSelectAll: (taskId: number) => void;
  updateReviewCase: (taskId: number, caseId: number, fields: Partial<ReviewCase>) => Promise<void>;
  syncToVersion: (taskId: number, versionId: number, deleteUnselected: boolean) => Promise<void>;
}

const BASE = '/api/modules/ai/tasks';
const CASE_BASE = '/api/modules/testcase/testcases';  // 用例审阅面板调用的用例 API

const PHASE_MESSAGES: Record<AgentPhase, string> = {
  idle: '',
  uploading: '上传并解析文件中…',
  understanding: '阅读文档、理解需求中…',
  strategizing: '分析测试范围、制定策略中…',
  executing: '执行测试任务中…',
  done: '任务完成',
  error: '处理失败',
};

/** 从 task 字段重建消息流（用于首次加载历史 task） */
function _rebuildMessages(task: TaskData): AgentMessage[] {
  const msgs: AgentMessage[] = [];
  msgs.push({
    role: 'user',
    content: task.intent || undefined,
    files: task.uploaded_files?.length ? task.uploaded_files : undefined,
  });
  if (task.context?.summary) {
    msgs.push({ role: 'agent', card: 'understand', taskId: task.id, content: task.context.summary });
  }
  const res = (task.result || {}) as Record<string, unknown>;
  const batchId = (res.batch_id as string | undefined) ?? null;
  const caseIds = (res.case_ids as number[] | undefined) ?? [];
  const steps = Array.isArray(res.steps) ? res.steps as Array<Record<string, unknown>> : [];
  const tpStep = steps.find((st) => st?.skill === 'extract_test_points');
  const tps = tpStep?.test_points as unknown[] | undefined;

  const finishedStatuses = ['done', 'failed', 'cancelled'];
  if (finishedStatuses.includes(task.status)) {
    if (batchId || caseIds.length > 0) {
      msgs.push({ role: 'agent', card: 'case_review', taskId: task.id });
    } else if (tps && Array.isArray(tps) && tps.length > 0) {
      msgs.push({ role: 'agent', card: 'test_points', taskId: task.id, content: JSON.stringify(tps) });
    } else {
      msgs.push({ role: 'agent', card: 'result', taskId: task.id });
    }
  } else if (task.status === 'running') {
    if (tps && Array.isArray(tps) && tps.length > 0) {
      msgs.push({ role: 'agent', card: 'test_points', taskId: task.id, content: JSON.stringify(tps) });
    }
    if (task.selected_strategy !== 'batch-generate') {
      msgs.push({ role: 'agent', card: 'progress', taskId: task.id });
    }
  }
  return msgs;
}

/** 后端 Message 格式（来自 /tasks/{id}/messages） */
interface DbMessage {
  role: string;
  content: string;
  citations?: Citation[];
  task_id?: number | null;
  created_at?: string | null;
}

/** 从后端加载任务的持久化消息（chat 类消息，用于补充卡片之间的对话历史） */
async function loadTaskMessages(taskId: number): Promise<DbMessage[]> {
  const r = await fetch(`/api/modules/ai/tasks/${taskId}/messages`);
  if (!r.ok) return [];
  const data = await r.json();
  return data.messages || [];
}

/** 将 DB 消息中属于 chat 交互的（非结构性卡片）转为 AgentMessage 补充到消息流中 */
function _supplementChatMessages(existing: AgentMessage[], dbMessages: DbMessage[]): AgentMessage[] {
  // 只取 user 和纯 assistant 消息（不含结构性内容的），过滤掉与已有卡片重复的
  const result = [...existing];
  for (const m of dbMessages) {
    // 跳过已在 _rebuildMessages 中覆盖的结构性消息（understand, strategies, result）
    const content = (m.content || '').trim();
    if (content.startsWith('【需求理解】') || content.startsWith('【测试策略建议】') ||
        content.startsWith('选择策略：') || content.includes('任务执行完成') || content.includes('任务执行失败')) {
      continue;
    }
    // 检查是否与已有消息重复
    const isDuplicate = existing.some(e => e.content === m.content && e.role === (m.role === 'assistant' ? 'agent' : 'user'));
    if (!isDuplicate) {
      result.push({
        role: (m.role === 'assistant' ? 'agent' : 'user') as 'user' | 'agent',
        content: m.content || undefined,
        card: 'chat' as const,
        taskId: m.task_id ?? undefined,
        citations: m.citations,
      });
    }
  }
  return result;
}

export const useTaskStore = create<TaskState>((set, get) => ({
  workMode: (localStorage.getItem('ai_work_mode') as WorkMode) || 'chat',
  chatConversationId: null,
  conversations: [],
  messagesByTask: {},
  messages: [],
  currentTask: null,
  tasks: [],
  pendingFiles: [],
  pendingFileNames: [],
  stepLogs: [],
  phase: 'idle',
  phaseMessage: '',
  batchProgress: null,
  selectedStrategy: null,
  streamingThinking: null,
  streamingMessage: null,
  thinkingLevel: 'off',
  kbMode: ((localStorage.getItem('ai_kb_mode') as 'off' | 'auto' | 'manual') === 'manual' ? 'manual' : 'auto') as 'off' | 'auto' | 'manual',
  selectedDocIds: [],
  abortCtrl: null,
  review: {} as Record<number, ReviewState>,
  trace: {} as Record<number, Record<number, TraceEntry[]>>,
  rca: {} as Record<number, TaskRca | null>,
  loadConversations: async () => {
    try {
      const r = await fetch(`/api/modules/ai/conversations`);
      if (!r.ok) return;
      const convs = await r.json();
      if (Array.isArray(convs)) {
        set({ conversations: convs });
      }
    } catch {
      // 静默失败
    }
  },

  selectConversation: async (convId: number) => {
    const { phase, messagesByTask } = get();
    if (phase !== 'idle' && phase !== 'done' && phase !== 'error') return;

    // 检查缓存
    let msgs: AgentMessage[] = messagesByTask[convId] ?? [];
    if (msgs.length === 0) {
      try {
        const r = await fetch(`/api/modules/ai/conversations/${convId}`);
        if (r.ok) {
          const data = await r.json();
          const dbMsgs = data.messages || [];
          msgs = dbMsgs.map((m: { role: string; content?: string; citations?: Citation[]; thinking?: string }) => ({
            role: m.role === 'assistant' ? 'agent' : 'user',
            content: m.content || '',
            card: 'chat' as const,
            thinking: m.thinking,
            citations: m.citations,
          }));
        }
      } catch {
        // 静默
      }
    }

    set({
      chatConversationId: convId,
      currentTask: null,
      messages: msgs,
      messagesByTask: { ...messagesByTask, [convId]: msgs },
      stepLogs: [],
      phase: 'idle',
      phaseMessage: '',
      selectedStrategy: null,
      streamingThinking: null,
      streamingMessage: null,
      abortCtrl: null,
    });
  },

  deleteConversation: async (convId: number) => {
    try {
      const r = await fetch(`/api/modules/ai/conversations/${convId}`, { method: 'DELETE' });
      if (!r.ok) return;
      set((s) => {
        const remaining = s.conversations.filter((c) => c.id !== convId);
        const restMessages = { ...s.messagesByTask };
        delete restMessages[convId];
        if (s.chatConversationId === convId) {
          return {
            conversations: remaining,
            messagesByTask: restMessages,
            chatConversationId: null,
            messages: [],
            pendingFiles: [],
            pendingFileNames: [],
            stepLogs: [],
            phase: 'idle',
            phaseMessage: '',
            selectedStrategy: null,
            streamingThinking: null,
            streamingMessage: null,
            abortCtrl: null,
          };
        }
        return { conversations: remaining, messagesByTask: restMessages };
      });
    } catch {
      // 静默
    }
  },

  loadAllHistory: async () => {
    await Promise.allSettled([get().loadTasks(), get().loadConversations()]);
  },

  setWorkMode: (mode: WorkMode) => {
    localStorage.setItem('ai_work_mode', mode);
    set({ workMode: mode });
  },

  addPendingFiles: (files: File[]) => {
    set((s) => ({
      pendingFiles: [...s.pendingFiles, ...files],
      pendingFileNames: [...s.pendingFileNames, ...files.map((f) => f.name)],
    }));
  },

  setThinkingLevel: (level) => set({ thinkingLevel: level }),
  setKbMode: (mode) => {
    localStorage.setItem('ai_kb_mode', mode);
    set({ kbMode: mode });
  },
  setSelectedDocIds: (ids) => set({ selectedDocIds: ids }),

  stopStreaming: () => {
    get().abortCtrl?.abort();
  },

  removePendingFile: (index: number) => {
    set((s) => ({
      pendingFiles: s.pendingFiles.filter((_, i) => i !== index),
      pendingFileNames: s.pendingFileNames.filter((_, i) => i !== index),
    }));
  },

  sendIntent: async (text: string) => {
    const { pendingFiles, pendingFileNames, thinkingLevel, kbMode, selectedDocIds, currentTask, workMode } = get();
    const hasFiles = pendingFiles.length > 0;
    const hasText = text.trim().length > 0;
    if (!hasFiles && !hasText) return;

    // KB模式 → use_kb flag
    const useKb = kbMode !== 'off';
    // 手动档：用用户勾选的文档ID；自动档：null（让RAG自己检索）
    const effectiveDocIds = kbMode === 'manual' && selectedDocIds.length > 0 ? selectedDocIds : undefined;

    // 继承上一任务的 document_ids 和 conversation_id
    const inheritedDocIds: number[] = (!hasFiles && currentTask?.context?.document_ids)
      ? currentTask.context.document_ids : [];

    // 添加用户消息
    set((s) => {
      const tid = s.currentTask?.id;
      const newMsgs = [...s.messages, {
        role: 'user' as const,
        content: hasText ? text : undefined,
        files: hasFiles ? pendingFileNames : undefined,
      }];
      return {
        messages: newMsgs,
        messagesByTask: tid ? { ...s.messagesByTask, [tid]: newMsgs } : s.messagesByTask,
        pendingFiles: [],
        pendingFileNames: [],
      };
    });

    // 有文件时先上传
    let uploadedFiles: { filename: string; content: string }[] = [];
    let docIds: number[] = [];
    if (hasFiles) {
      set({ phase: 'uploading', phaseMessage: PHASE_MESSAGES.uploading });
      const formData = new FormData();
      for (const f of pendingFiles) formData.append('files', f);
      const uploadRes = await fetch(`${BASE}/upload`, { method: 'POST', body: formData });
      if (uploadRes.ok) {
        const data = await uploadRes.json();
        uploadedFiles = data.files || [];
        docIds = data.document_ids || [];
      }
    }

    const finalDocIds = hasFiles ? docIds : [...(docIds.length ? docIds : inheritedDocIds)];
    // 手动档：由用户明确选定的知识库文档ID；自动档：传 undefined（让 RAG 自主在全知识库/当前项目检索）
    const ragDocIds = kbMode === 'manual'
      ? (effectiveDocIds && effectiveDocIds.length > 0 ? effectiveDocIds : undefined)
      : undefined;

    if (workMode === 'chat') {
      await get()._sendChat(text, uploadedFiles, null, thinkingLevel, useKb, ragDocIds);
    } else {
      const convId = currentTask?.conversation_id ?? undefined;
      // 任务模式下：finalDocIds 为本次上传/关联的需求文档ID，ragDocIds 为手动指定的额外检索范围
      await get()._sendTask(text, uploadedFiles, null, null, thinkingLevel, useKb, finalDocIds, convId, kbMode, ragDocIds);
    }
  },

  // 对话模式管道：调用 /api/modules/ai/tasks/chat（流式问答+思维链，不生成测试用例）
  _sendChat: async (text: string, uploadedFiles: { filename: string; content: string }[], projectId: number | null, thinkingLevel: string, useKb: boolean, documentIds?: number[]) => {
    try {
      set({ phase: 'executing', phaseMessage: '', streamingThinking: null, streamingMessage: null });
      const abortCtrl = new AbortController();
      set({ abortCtrl });

      let prompt = text;
      if (uploadedFiles && uploadedFiles.length > 0) {
        const fileContentStr = uploadedFiles.map(f => `--- ${f.filename} ---\n${f.content}`).join('\n\n');
        prompt = `${prompt}\n\n【当前上传文档全文】\n${fileContentStr}`.trim();
      }

      const { currentTask, chatConversationId } = get();
      const activeConvId = currentTask?.conversation_id ?? chatConversationId ?? undefined;

      const res = await fetch(`${BASE}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: prompt,
          thinking_level: thinkingLevel,
          task_id: currentTask?.id ?? undefined,
          conversation_id: activeConvId,
          use_kb: useKb,
          document_ids: documentIds && documentIds.length > 0 ? documentIds : undefined,
          project_id: projectId ?? undefined,
        }),
        signal: abortCtrl.signal,
      });

      if (!res.ok || !res.body) {
        const errText = await res.text().catch(() => '');
        const parsed = parseLLMError(errText || `HTTP ${res.status}`, res.status);
        toast.error(parsed.message);
        set((s) => {
          const tid = s.currentTask?.id;
          const newMsgs = [...s.messages, { role: 'agent' as const, content: `⚠️ ${parsed.message}` }];
          return {
            phase: 'error' as const, phaseMessage: parsed.message, streamingThinking: null, streamingMessage: null, abortCtrl: null,
            messages: newMsgs,
            messagesByTask: tid ? { ...s.messagesByTask, [tid]: newMsgs } : s.messagesByTask,
          };
        });
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let fullMessage = '';
      let fullThinking = '';
      let streamCitations: Citation[] = [];

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop()!;
        for (const evt of events) {
          const type = evt.match(/^event: (.+)$/m)?.[1];
          const dataStr = evt.match(/^data: (.+)$/m)?.[1] ?? '{}';
          let data: { text?: string; message?: string; conversation_id?: number; citations?: Citation[] };
          try { data = JSON.parse(dataStr); } catch { continue; }

          if (type === 'citations') {
            if (data.citations && Array.isArray(data.citations)) {
              streamCitations = data.citations;
            }
          }
          if (type === 'thinking') {
            if (get().thinkingLevel !== 'off') {
              fullThinking += (data.text || '');
              set({ streamingThinking: fullThinking });
            }
          }
          if (type === 'token') {
            fullMessage += (data.text || '');
            set({ streamingMessage: fullMessage });
          }
          if (type === 'done') {
            if (data.conversation_id) {
              set({ chatConversationId: data.conversation_id });
            }
            if (data.citations && Array.isArray(data.citations) && streamCitations.length === 0) {
              streamCitations = data.citations;
            }
          }
          if (type === 'error') {
            const parsed = parseLLMError(data.message);
            toast.error(parsed.message);
            fullMessage += `\n\n⚠️ ${parsed.message}`;
          }
        }
      }

      set((s) => {
        const tid = s.currentTask?.id;
        const convId = s.chatConversationId;
        const newMsgs: AgentMessage[] = [
          ...s.messages,
          {
            role: 'agent',
            card: 'chat',
            content: fullMessage,
            thinking: get().thinkingLevel !== 'off' && fullThinking ? fullThinking : undefined,
            taskId: tid,
            citations: streamCitations.length > 0 ? streamCitations : undefined,
          },
        ];
        const updatedMessagesByTask = { ...s.messagesByTask };
        if (tid) updatedMessagesByTask[tid] = newMsgs;
        if (convId) updatedMessagesByTask[convId] = newMsgs;
        return {
          phase: 'idle' as const,
          phaseMessage: '',
          streamingThinking: null,
          streamingMessage: null,
          abortCtrl: null,
          messages: newMsgs,
          messagesByTask: updatedMessagesByTask,
        };
      });
      get().loadConversations();
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') {
        set((s) => {
          const tid = s.currentTask?.id;
          const newMsgs = [...s.messages, { role: 'agent' as const, card: 'chat' as const, content: '（已停止生成）' }];
          return {
            phase: 'idle' as const, phaseMessage: '', streamingThinking: null, streamingMessage: null, abortCtrl: null,
            messages: newMsgs,
            messagesByTask: tid ? { ...s.messagesByTask, [tid]: newMsgs } : s.messagesByTask,
          };
        });
        return;
      }
      const msg = e instanceof Error ? e.message : String(e);
      toast.error(msg);
      set({ phase: 'error', phaseMessage: msg, streamingThinking: null, streamingMessage: null, abortCtrl: null });
    }
  },


  // 统一任务管道：所有消息走 understand → strategize → execute（LLM 做意图识别）
  _sendTask: async (text: string, uploadedFiles: { filename: string; content: string }[], currentProjectId: number | null, currentVersionId: number | null, thinkingLevel: string, useKb: boolean, documentIds?: number[], conversationId?: number, kbMode?: string, manualDocIds?: number[]) => {
    try {
      // understand + strategize（流式 SSE）
      set({ phase: 'understanding', phaseMessage: PHASE_MESSAGES.understanding, streamingThinking: null, streamingMessage: null });
      const abortCtrl = new AbortController();
      set({ abortCtrl });

      const r = await fetch(`${BASE}/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          intent: text || '请分析我上传的文档并生成测试用例',
          project_id: currentProjectId,
          version_id: currentVersionId,
          files: uploadedFiles,
          thinking_level: thinkingLevel,
          use_kb: useKb,
          document_ids: documentIds ?? [],  // 贯穿全链路的文档ID
          kb_mode: kbMode || 'auto',
          manual_doc_ids: manualDocIds ?? [],
          conversation_id: conversationId ?? undefined,  // 关联已有会话（修复拆分问题）
        }),
        signal: abortCtrl.signal,
      });

      if (!r.ok || !r.body) {
        if (r.status === 404 || r.status === 501 || r.status === 405) {
          await get()._sendIntentSync(text || '请分析我上传的文档并生成测试用例', uploadedFiles, currentProjectId, currentVersionId, documentIds, conversationId);
          return;
        }
        const errText = await r.text().catch(() => '');
        const parsed = parseLLMError(errText || `HTTP ${r.status}`, r.status);
        toast.error(parsed.message);
        set((s) => {
          const tid = s.currentTask?.id;
          const newMsgs = [...s.messages, { role: 'agent' as const, content: parsed.message }];
          return {
            phase: 'error' as const, phaseMessage: parsed.message, streamingThinking: null, streamingMessage: null, abortCtrl: null,
            messages: newMsgs,
            messagesByTask: tid ? { ...s.messagesByTask, [tid]: newMsgs } : s.messagesByTask,
          };
        });
        return;
      }

      const reader = r.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let task: TaskData | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop()!;
        for (const evt of events) {
          const type = evt.match(/^event: (.+)$/m)?.[1];
          const dataStr = evt.match(/^data: (.+)$/m)?.[1] ?? '{}';
          let data: {
            phase?: string; text?: string; summary?: string; task?: unknown;
            step_index?: number; current?: number; total?: number; skill?: string;
            status?: string; result?: Record<string, unknown>; reason?: string; failures?: unknown[];
            iteration?: number; params?: Record<string, unknown>;
            rca?: Record<string, unknown>; desc?: string; error?: string; message?: string; trace?: TraceEntry[];
            [key: string]: unknown;
          };
          try { data = JSON.parse(dataStr); } catch { continue; }

          if (type === 'phase') {
            const p = data.phase as AgentPhase;
            set({ phase: p, phaseMessage: PHASE_MESSAGES[p] || '' });
          }
          if (type === 'thinking') {
            if (get().thinkingLevel !== 'off') {
              set((s) => ({ streamingThinking: (s.streamingThinking || '') + (data.text || '') }));
            }
          }
          if (type === 'guidance') {
            set((s) => {
              const tid = s.currentTask?.id;
              const newMsgs = [...s.messages, { role: 'agent' as const, card: 'chat' as const, content: data.text as string }];
              return {
                streamingThinking: null,
                messages: newMsgs,
                messagesByTask: tid ? { ...s.messagesByTask, [tid]: newMsgs } : s.messagesByTask,
              };
            });
          }
          if (type === 'understand_done') {
            if ((data as Record<string, unknown>).is_actionable === false || (data as Record<string, unknown>).intent_type === 'greeting_or_empty') {
              continue;
            }
            set((s) => {
              const tid = s.currentTask?.id;
              const newMsgs = [...s.messages, { role: 'agent' as const, card: 'understand' as const, content: data.summary }];
              return {
                streamingThinking: null,
                messages: newMsgs,
                messagesByTask: tid ? { ...s.messagesByTask, [tid]: newMsgs } : s.messagesByTask,
              };
            });
          }
          if (type === 'done') {
            task = (data.task as TaskData) || null;
            const shouldAutoExec = !!(task && (task.status === 'running' || !!task.selected_strategy));
            set((s) => {
              const tid = task?.id;
              const newMsgs: AgentMessage[] = (shouldAutoExec && task)
                ? [...s.messages, { role: 'agent', card: 'progress', taskId: task.id }]
                : s.messages;
              return {
                currentTask: task,
                selectedStrategy: task?.selected_strategy ?? null,
                phase: shouldAutoExec ? ('executing' as const) : ('idle' as const),
                phaseMessage: shouldAutoExec ? PHASE_MESSAGES.executing : '',
                streamingThinking: null, streamingMessage: null, abortCtrl: null,
                stepLogs: shouldAutoExec ? [] : s.stepLogs,
                messages: newMsgs,
                messagesByTask: tid ? { ...s.messagesByTask, [tid]: newMsgs } : s.messagesByTask,
              };
            });
            get().loadAllHistory();
            if (shouldAutoExec && task) {
              get().streamTask(task.id);
            }
          }

          if (type === 'error') {
            const parsed = parseLLMError(data.message);
            toast.error(parsed.message);
            set((s) => {
              const tid = s.currentTask?.id;
              const newMsgs = [...s.messages, { role: 'agent' as const, content: parsed.message }];
              return {
                phase: 'error' as const, phaseMessage: parsed.message,
                streamingThinking: null, streamingMessage: null, abortCtrl: null,
                messages: newMsgs,
                messagesByTask: tid ? { ...s.messagesByTask, [tid]: newMsgs } : s.messagesByTask,
              };
            });
            // 后端已删除失败任务 -> 刷新列表让 currentTask 失效，避免切换 tab 后出现重复会话
            get().loadAllHistory();
          }
        }
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') {
        set((s) => {
          const tid = s.currentTask?.id;
          const newMsgs = [...s.messages, { role: 'agent' as const, content: '（已取消）' }];
          return {
            phase: 'idle' as const, phaseMessage: '已取消', streamingThinking: null, streamingMessage: null, abortCtrl: null,
            messages: newMsgs,
            messagesByTask: tid ? { ...s.messagesByTask, [tid]: newMsgs } : s.messagesByTask,
          };
        });
      } else {
        const parsed = parseLLMError((e as Error)?.message);
        toast.error(parsed.message);
        set((s) => {
          const tid = s.currentTask?.id;
          const newMsgs = [...s.messages, { role: 'agent' as const, content: parsed.message }];
          return {
            phase: 'error' as const, phaseMessage: parsed.message,
            streamingThinking: null, streamingMessage: null, abortCtrl: null,
            messages: newMsgs,
            messagesByTask: tid ? { ...s.messagesByTask, [tid]: newMsgs } : s.messagesByTask,
          };
        });
        // 失败任务可能已持久化但执行异常 -> 刷新列表同步状态
        get().loadTasks();
      }
    }
  },

  // 降级路径：流式端点不可用时回退到同步 POST /tasks（旧逻辑）
  _sendIntentSync: async (intent: string, uploadedFiles: { filename: string; content: string }[], projectId: number | null, versionId: number | null, documentIds?: number[], conversationId?: number) => {
    set({ phase: 'understanding', phaseMessage: PHASE_MESSAGES.understanding });
    const r = await fetch(`${BASE}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        intent,
        project_id: projectId,
        version_id: versionId,
        files: uploadedFiles,
        document_ids: documentIds ?? [],
        conversation_id: conversationId ?? undefined,
      }),
    });
    if (!r.ok) {
      const msg = await r.text();
      set((s) => {
        const tid = s.currentTask?.id;
        const newMsgs = [...s.messages, { role: 'agent' as const, content: `处理失败: ${msg}` }];
        return {
          phase: 'error' as const, phaseMessage: `处理失败: ${msg}`,
          messages: newMsgs,
          messagesByTask: tid ? { ...s.messagesByTask, [tid]: newMsgs } : s.messagesByTask,
        };
      });
      return;
    }
    const task: TaskData = await r.json();
    const shouldAutoExec = !!(task.status === 'running' || !!task.selected_strategy);
    set((s) => {
      const tid = task.id;
      const newMsgs: AgentMessage[] = [
        ...s.messages,
        {
          role: 'agent' as const, card: 'understand' as const, taskId: task.id,
          content: task.context?.summary,
        },
        ...(shouldAutoExec ? [{ role: 'agent' as const, card: 'progress' as const, taskId: task.id }] : []),
      ];
      return {
        currentTask: task,
        selectedStrategy: task.selected_strategy ?? null,
        phase: shouldAutoExec ? ('executing' as const) : ('idle' as const),
        phaseMessage: shouldAutoExec ? PHASE_MESSAGES.executing : '',
        stepLogs: shouldAutoExec ? [] : s.stepLogs,
        messages: newMsgs,
        messagesByTask: { ...s.messagesByTask, [tid]: newMsgs },
      };
    });
    get().loadAllHistory();
    if (shouldAutoExec) {
      get().streamTask(task.id);
    }
  },

  // 加载历史 Task 到工作台：_rebuildMessages 构建结构性卡片 + DB消息补充chat历史；若仍在执行中则自动重连流式进度
  selectTask: async (id: number) => {
    const { tasks, phase, messagesByTask } = get();
    if (phase !== 'idle' && phase !== 'done' && phase !== 'error') return;
    const cachedTask = tasks.find((t) => t.id === id);
    if (!cachedTask) return;
    let task: TaskData = cachedTask;

    // 从后端拉取最新 task 状态（避免侧边栏缓存过期或刷新后丢失实时状态）
    try {
      const tr = await fetch(`${BASE}/${id}`);
      if (tr.ok) {
        task = await tr.json() as TaskData;
      }
    } catch { /* 静默使用缓存 */ }

    const isRunning = task.status === 'running';
    // 运行中任务或尚无缓存时重建结构性卡片，确保刷新/重连后也能看到进度与结果
    let msgs: AgentMessage[] = (!isRunning && messagesByTask[id]) ? messagesByTask[id] : [];
    if (msgs.length === 0) {
      msgs = _rebuildMessages(task);
      // 补充 DB 中的 chat 历史（不覆盖结构性卡片）
      try {
        const dbMessages = await loadTaskMessages(id);
        if (dbMessages.length > 0) {
          msgs = _supplementChatMessages(msgs, dbMessages);
        }
      } catch { /* 静默降级 */ }
    }

    const finishedStatuses = ['done', 'failed', 'cancelled'];
    const nextPhase: AgentPhase = isRunning
      ? 'executing'
      : (finishedStatuses.includes(task.status) ? (task.status === 'done' ? 'done' : 'idle') : 'idle');
    const nextPhaseMsg = isRunning
      ? (task.selected_strategy === 'batch-generate' ? '批量生成用例中…' : PHASE_MESSAGES.executing)
      : '';

    const batchPoints =
      isRunning && task.selected_strategy === 'batch-generate'
        ? ((task.plan?.[0]?.params?.test_points as unknown[] | undefined) ?? [])
        : [];
    const initialBatchProgress: BatchProgress | null =
      batchPoints.length > 0
        ? { current: 0, total: batchPoints.length, generated: 0, failed: 0, stage: 'generating' }
        : null;

    set({
      currentTask: task,
      chatConversationId: null,
      messages: msgs,
      messagesByTask: { ...messagesByTask, [id]: msgs },
      stepLogs: [],
      phase: nextPhase,
      phaseMessage: nextPhaseMsg,
      batchProgress: initialBatchProgress,
      selectedStrategy: task.selected_strategy,
      streamingThinking: null,
      streamingMessage: null,
      abortCtrl: null,
    });

    if (isRunning) {
      get().streamTask(id);
    }
  },

  selectStrategy: async (strategyId: string) => {
    const { currentTask } = get();
    if (!currentTask) return;
    set({ selectedStrategy: strategyId, phase: 'executing', phaseMessage: PHASE_MESSAGES.executing });

    // Agent 执行进度卡片
    set((s) => {
      const tid = currentTask.id;
      const newMsgs = [...s.messages, { role: 'agent' as const, card: 'progress' as const, taskId: currentTask.id }];
      return {
        messages: newMsgs,
        messagesByTask: { ...s.messagesByTask, [tid]: newMsgs },
        stepLogs: [],
      };
    });

    try {
      const r = await fetch(`${BASE}/${currentTask.id}/select`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          strategy_id: strategyId,
          project_id: null,
          version_id: null,
        }),
      });
      if (!r.ok) {
        const msg = await r.text();
        set((s) => {
          const tid = currentTask.id;
          const newMsgs = [...s.messages, { role: 'agent' as const, content: `执行失败: ${msg}` }];
          return {
            phase: 'error' as const, phaseMessage: `执行失败: ${msg}`,
            messages: newMsgs,
            messagesByTask: { ...s.messagesByTask, [tid]: newMsgs },
          };
        });
        return;
      }
      const task: TaskData = await r.json();
      set({ currentTask: task });
      get().streamTask(currentTask.id);
    } catch (e) {
      set({
        phase: 'error', phaseMessage: `网络错误: ${(e as Error).message}`,
      });
    }
  },

  // 内部：SSE 流式监听
  streamTask: async (taskId: number) => {
    try {
      const res = await fetch(`${BASE}/${taskId}/stream`);
      if (!res.body) return;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop()!;
        for (const evt of events) {
          const type = evt.match(/^event: (.+)$/m)?.[1];
          const dataStr = evt.match(/^data: (.+)$/m)?.[1] ?? '{}';
          let data: {
            phase?: string; text?: string; summary?: string; task?: unknown;
            step_index?: number; current?: number; total?: number; skill?: string;
            status?: string; result?: Record<string, unknown>; reason?: string; failures?: unknown[];
            iteration?: number; params?: Record<string, unknown>;
            rca?: Record<string, unknown>; desc?: string; error?: string; message?: string; trace?: TraceEntry[];
            [key: string]: unknown;
          };
          try { data = JSON.parse(dataStr); } catch { continue; }

          if (type === 'step_start') {
            set((s) => ({
              phaseMessage: `${data.current}/${data.total}: ${data.desc}`,
              stepLogs: [...s.stepLogs, {
                step_index: data.step_index ?? 0, type: 'step_start',
                skill: data.skill, desc: data.desc, current: data.current, total: data.total,
              }],
            }));
          }
          if (type === 'step_done') {
            set((s) => ({
              stepLogs: s.stepLogs.map((log) =>
                log.step_index === data.step_index && log.type === 'step_start'
                  ? { ...log, type: 'step_done', result: data.result } : log
              ),
            }));
          }
          if (type === 'step_error') {
            set((s) => ({
              stepLogs: s.stepLogs.map((log) =>
                log.step_index === data.step_index && log.type === 'step_start'
                  ? { ...log, type: 'step_error', error: data.error } : log
              ),
            }));
          }
          // 进度事件（批量生成时实时更新进度文案与百分比进度条）
          if (type === 'progress') {
            const total = typeof data.total === 'number' ? data.total : undefined;
            const current = typeof data.current === 'number' ? data.current : undefined;
            const generated = typeof data.generated === 'number' ? data.generated : undefined;
            const failed = typeof data.failed === 'number' ? data.failed : 0;
            const stage = data.stage === 'validating' ? 'validating' : 'generating';
            const currentSummary = typeof data.current_summary === 'string' ? data.current_summary : undefined;
            set((s) => ({
              phaseMessage: data.message || '处理中…',
              batchProgress: total && total > 0
                ? {
                    current: current ?? s.batchProgress?.current ?? 0,
                    total,
                    generated: generated ?? s.batchProgress?.generated ?? 0,
                    failed,
                    currentSummary: currentSummary ?? s.batchProgress?.currentSummary,
                    stage,
                  }
                : s.batchProgress,
            }));
          }
          // ReAct Agent 事件：action / observation / reflection / decision / aborted
          if (type === 'action') {
            const step_index = data.step_index ?? 0;
            const iteration = data.iteration ?? 0;
            const { skill, desc, params } = data;
            set((s) => {
              const taskTrace = s.trace[taskId] || {};
              const stepEntries = taskTrace[step_index] ? [...taskTrace[step_index]] : [];
              while (stepEntries.length <= iteration) stepEntries.push({} as TraceEntry);
              stepEntries[iteration] = {
                ...(stepEntries[iteration] || {}),
                step_index, iteration,
                action: { skill: skill ?? '', desc: desc ?? '', params: params || {} },
                observation: {}, reflection: null, decision: 'continue',
              };
              return { trace: { ...s.trace, [taskId]: { ...taskTrace, [step_index]: stepEntries } } };
            });
          }
          if (type === 'observation') {
            const step_index = data.step_index ?? 0;
              const iteration = data.iteration ?? 0;
            set((s) => {
              const taskTrace = s.trace[taskId] || {};
              const stepEntries = taskTrace[step_index] ? [...taskTrace[step_index]] : [];
              while (stepEntries.length <= iteration) stepEntries.push({} as TraceEntry);
              stepEntries[iteration] = {
                ...(stepEntries[iteration] || {}),
                observation: { status: data.status, failures: data.failures, ...data },
              };
              return { trace: { ...s.trace, [taskId]: { ...taskTrace, [step_index]: stepEntries } } };
            });
          }
          if (type === 'reflection' && data.result) {
            const step_index = data.step_index ?? 0;
            const iteration = data.iteration ?? 0;
            const result = data.result as TraceEntry['reflection'];
            set((s) => {
              const taskTrace = s.trace[taskId] || {};
              const stepEntries = taskTrace[step_index] ? [...taskTrace[step_index]] : [];
              if (stepEntries[iteration]) {
                stepEntries[iteration] = { ...stepEntries[iteration], reflection: result };
              }
              return { trace: { ...s.trace, [taskId]: { ...taskTrace, [step_index]: [...stepEntries] } } };
            });
          }
          if (type === 'decision') {
            const step_index = data.step_index ?? 0;
            const iteration = data.iteration ?? 0;
            const decision = data.decision as Decision;
            set((s) => {
              const taskTrace = s.trace[taskId] || {};
              const stepEntries = taskTrace[step_index] ? [...taskTrace[step_index]] : [];
              if (stepEntries[iteration]) {
                stepEntries[iteration] = { ...stepEntries[iteration], decision };
              }
              return { trace: { ...s.trace, [taskId]: { ...taskTrace, [step_index]: [...stepEntries] } } };
            });
          }
          if (type === 'aborted') {
            set((s) => ({
              rca: { ...s.rca, [taskId]: { step_index: data.step_index ?? 0, reason: data.reason ?? '', rca: data.rca || {}, trace: data.trace || [] } },
            }));
          }
          if (type === 'done') {
            const tr = await fetch(`${BASE}/${taskId}`);
            const finalTask: TaskData = await tr.json();
            // 按 result 产物分支决定卡片类型：
            // - result.batch_id 存在 → 批量生成产物，弹 case_review 审阅卡片
            // - result.steps 含 extract_test_points 且产 test_points → 弹 test_points 确认卡片
            // - 否则 → 默认 result 卡片
            const result = (finalTask.result || {}) as Record<string, unknown>;
            const batchId = (result.batch_id as string | undefined) ?? null;
            const caseIds = (result.case_ids as number[] | undefined) ?? [];
            let card: AgentMessage['card'] = 'result';
            let content: string | undefined;
            if (batchId || caseIds.length > 0) {
              card = 'case_review';
            } else {
              // step 字典里 skill 返回字段被展开到顶层（executor.py:108 / reactor.py:215），
              // 故 test_points 直接在 step 对象上，而非 step.result.test_points。
              const steps = Array.isArray(result.steps) ? result.steps as Array<Record<string, unknown>> : [];
              const tpStep = steps.find((st) => st?.skill === 'extract_test_points');
              const tps = tpStep?.test_points as unknown[] | undefined;
              if (tps && Array.isArray(tps) && tps.length > 0) {
                card = 'test_points';
                content = JSON.stringify(tps);
              }
            }
            set((s) => {
              const hasSameCard = s.messages.some(
                (m) => m.taskId === taskId && m.card === card && (card !== 'test_points' || m.content === content)
              );
              const newMsgs = hasSameCard
                ? s.messages
                : [...s.messages, { role: 'agent' as const, card, taskId, ...(content ? { content } : {}) }];
              return {
                currentTask: finalTask, phase: 'done' as const, phaseMessage: PHASE_MESSAGES.done,
                batchProgress: null,
                messages: newMsgs,
                messagesByTask: { ...s.messagesByTask, [taskId]: newMsgs },
              };
            });
            get().loadAllHistory();
            return;
          }
          if (type === 'error') {
            const tr = await fetch(`${BASE}/${taskId}`);
            const finalTask: TaskData = await tr.json();
            set((s) => {
              const newMsgs = [...s.messages, { role: 'agent' as const, card: 'result' as const, taskId }];
              return {
                currentTask: finalTask, phase: 'error' as const, phaseMessage: finalTask.error || '执行失败',
                batchProgress: null,
                messages: newMsgs,
                messagesByTask: { ...s.messagesByTask, [taskId]: newMsgs },
              };
            });
            get().loadAllHistory();
            return;
          }
          if (type === 'cancelled') {
            set({ phase: 'idle', phaseMessage: '已取消', batchProgress: null });
            return;
          }
        }
      }
    } catch {
      set({ phase: 'error', phaseMessage: '连接中断' });
    }
  },

  // 两阶段生成闭环 · 阶段1增量补充：在已有测试点基础上增量分析并补充
  supplementPoints: async (taskId, supplementText, existingPoints) => {
    try {
      const res = await fetch(`${BASE}/${taskId}/supplement-points`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          supplement_text: supplementText,
          existing_points: existingPoints,
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        const parsed = parseLLMError(errText || `HTTP ${res.status}`, res.status);
        toast.error(parsed.message);
        return null;
      }
      const data: {
        added: Record<string, unknown>[];
        test_points: Record<string, unknown>[];
        added_count: number;
        total: number;
      } = await res.json();

      const serialized = JSON.stringify(data.test_points);
      set((s) => {
        const updateMsgs = (list: AgentMessage[]) =>
          list.map((m) =>
            m.card === 'test_points' && m.taskId === taskId
              ? { ...m, content: serialized }
              : m
          );
        const updatedMsgs = updateMsgs(s.messages);
        const taskMsgs = s.messagesByTask[taskId] ? updateMsgs(s.messagesByTask[taskId]) : updatedMsgs;
        return {
          messages: updatedMsgs,
          messagesByTask: { ...s.messagesByTask, [taskId]: taskMsgs },
        };
      });
      return data;
    } catch (e) {
      const parsed = parseLLMError((e as Error)?.message);
      toast.error(parsed.message);
      return null;
    }
  },

  // 两阶段生成闭环 · 阶段2：用户确认测试点范围后触发批量生成
  generateBatch: async (taskId, testPoints, projectId, versionId) => {
    set({
      phase: 'executing',
      phaseMessage: `开始批量生成用例（0/${testPoints.length}）`,
      batchProgress: {
        current: 0,
        total: testPoints.length,
        generated: 0,
        failed: 0,
        stage: 'generating',
      },
    });
    const pid = projectId ?? null;
    const vid = versionId ?? null;
    const res = await fetch(`${BASE}/${taskId}/generate-batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        test_points: testPoints,
        project_id: pid,
        version_id: vid,
      }),
    });
    if (!res.ok) {
      const msg = `批量生成请求失败（${res.status}）`;
      set({ phase: 'error', phaseMessage: msg, batchProgress: null });
      toast.error(msg);
      return;
    }
    const task: TaskData = await res.json();
    set({ currentTask: task });
    // 监听生成进度；done 事件处理器会按 result.batch_id 自动推 case_review 卡片
    await get().streamTask(task.id);
  },

  loadTasks: async () => {
    try {
      const r = await fetch(`${BASE}`);
      if (!r.ok) return;
      const tasks: TaskData[] = await r.json();
      // 防御：API 返回空数组时不覆盖现有列表（避免会话列表闪烁消失）
      if (!Array.isArray(tasks)) return;
      set((s) => {
        // 验证 currentTask 仍在列表中
        if (s.currentTask && !tasks.some((t) => t.id === s.currentTask!.id)) {
          // task 被后端删除：保留 messages 供用户查看错误提示，但回到 idle
          return {
            tasks,
            phase: 'idle' as const,
            phaseMessage: '',
          };
        }
        return { tasks };
      });
    } catch {
      // 静默失败：网络异常不覆盖已有数据
    }
  },

  deleteTask: async (id: number) => {
    const r = await fetch(`${BASE}/${id}`, { method: 'DELETE' });
    if (!r.ok) return;  // API 失败时不更新本地状态（防止删除后恢复）
    set((s) => {
      const remaining = s.tasks.filter((t) => t.id !== id);
      const restMessages = { ...s.messagesByTask };
      delete restMessages[id];
      if (s.currentTask?.id === id) {
        return {
          tasks: remaining,
          messagesByTask: restMessages,
          currentTask: null,
          messages: [],
          pendingFiles: [],
          pendingFileNames: [],
          stepLogs: [],
          phase: 'idle',
          phaseMessage: '',
          batchProgress: null,
          selectedStrategy: null,
          streamingThinking: null,
          streamingMessage: null,
          
          abortCtrl: null,
        };
      }
      return { tasks: remaining, messagesByTask: restMessages };
    });
  },

  resetConversation: () => {
    get().abortCtrl?.abort();
    set({
      messages: [], currentTask: null, pendingFiles: [], pendingFileNames: [],
      stepLogs: [], phase: 'idle', phaseMessage: '', batchProgress: null, selectedStrategy: null,
      streamingThinking: null, streamingMessage: null, abortCtrl: null,
      chatConversationId: null,
    });
  },


  // 用例审阅面板：加载某批次的用例到审阅状态
  loadBatchCases: async (taskId, batchId) => {
    try {
      let res: Response | null = null;
      if (batchId) {
        res = await fetch(`${CASE_BASE}/batch/${batchId}`);
      }
      if (!res || !res.ok) {
        res = await fetch(`${CASE_BASE}?task_id=${taskId}`);
      }
      if (!res.ok) {
        set((s) => ({
          review: {
            ...s.review,
            [taskId]: {
              caseIds: [], cases: [], selectedIds: new Set(),
              editingId: null, targetVersionId: null, syncStatus: 'idle',
              batchId, loaded: true, loadError: `加载失败（${res?.status}）`,
            },
          },
        }));
        return;
      }
      const cases: ReviewCase[] = await res.json();
      set((s) => ({
        review: {
          ...s.review,
          [taskId]: {
            caseIds: cases.map((c) => c.id),
            cases,
            selectedIds: new Set(cases.map((c) => c.id)),
            editingId: null,
            targetVersionId: null,
            syncStatus: 'idle',
            batchId,
            loaded: true,
            loadError: null,
          },
        },
      }));
    } catch {
      set((s) => ({
        review: {
          ...s.review,
          [taskId]: {
            caseIds: [], cases: [], selectedIds: new Set(),
            editingId: null, targetVersionId: null, syncStatus: 'idle',
            batchId, loaded: true, loadError: '网络错误',
          },
        },
      }));
    }
  },

  // 切换单条用例的选中态
  toggleSelect: (taskId, caseId) => {
    set((s) => {
      const r = s.review[taskId];
      if (!r) return {};
      const next = new Set(r.selectedIds);
      if (next.has(caseId)) next.delete(caseId);
      else next.add(caseId);
      return { review: { ...s.review, [taskId]: { ...r, selectedIds: next } } };
    });
  },

  // 全选 / 全不选
  toggleSelectAll: (taskId) => {
    set((s) => {
      const r = s.review[taskId];
      if (!r) return {};
      const allSelected = r.selectedIds.size === r.cases.length;
      return {
        review: {
          ...s.review,
          [taskId]: {
            ...r,
            selectedIds: allSelected ? new Set() : new Set(r.cases.map((c) => c.id)),
          },
        },
      };
    });
  },

  // 更新单条用例字段，并刷新该批次
  updateReviewCase: async (taskId, caseId, fields) => {
    await fetch(`${CASE_BASE}/${caseId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fields),
    });
    const r = get().review[taskId];
    if (r?.batchId) {
      await get().loadBatchCases(taskId, r.batchId);
    }
  },

  // 将选中用例同步到指定版本（可选删除未选中）
  syncToVersion: async (taskId, versionId, deleteUnselected) => {
    const r = get().review[taskId];
    if (!r) return;
    set((s) => ({
      review: { ...s.review, [taskId]: { ...r, syncStatus: 'syncing' } },
    }));
    await fetch(`${CASE_BASE}/batch-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        case_ids: Array.from(r.selectedIds),
        version_id: versionId,
        delete_unselected: deleteUnselected,
        batch_id: r.batchId,
      }),
    });
    set((s) => ({
      review: { ...s.review, [taskId]: { ...r, syncStatus: 'done' } },
    }));
  },
}));
