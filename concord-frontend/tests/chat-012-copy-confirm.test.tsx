/// <reference types="@testing-library/jest-dom/vitest" />
// FIX-chat-012 — Copy on a message shows a visible confirmation.
// The render harness (mocks + seed helpers + beforeEach) is copied from
// tests/chat-workspace-panel.test.tsx, which owns the full
// ChatWorkspacePanel render harness. Child panels are stubbed with thin
// fakes, so the assertions are about this component's wiring.

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { lensRun } from '@/lib/api/client';

if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = vi.fn();
}

// ── api client ──────────────────────────────────────────────────────────────
const apiGet = vi.fn();
const apiPost = vi.fn();
const apiPut = vi.fn();
const apiDelete = vi.fn();
const apiPatch = vi.fn();
const feedbackFn = vi.fn();
const forgeFn = vi.fn();
const lensDeleteFn = vi.fn();
const cogStatusFn = vi.fn();
// Choosing ConKay routes to its own lens; nothing here exercises that, but
// the panel holds a router.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({ data: { ok: true, result: {} } })),
  api: {
    get: (...a: unknown[]) => apiGet(...a),
    post: (...a: unknown[]) => apiPost(...a),
    put: (...a: unknown[]) => apiPut(...a),
    delete: (...a: unknown[]) => apiDelete(...a),
    patch: (...a: unknown[]) => apiPatch(...a),
  },
  apiHelpers: {
    cognitive: { status: () => cogStatusFn() },
    chat: { feedback: (...a: unknown[]) => feedbackFn(...a) },
    forge: { hybrid: (...a: unknown[]) => forgeFn(...a) },
    lens: { delete: (...a: unknown[]) => lensDeleteFn(...a) },
  },
}));
vi.mock('@/lib/api/base', () => ({ getApiBase: () => '' }));

// ── realtime ────────────────────────────────────────────────────────────────
const eventHandlers: Record<string, (d: unknown) => void> = {};
vi.mock('@/lib/realtime/event-bus', () => ({
  useEvent: (name: string, handler: (d: unknown) => void) => {
    eventHandlers[name] = handler;
  },
}));
vi.mock('@/lib/realtime/socket', () => ({
  subscribe: vi.fn(() => () => {}),
  connectSocket: vi.fn(),
  onConnectionLost: vi.fn(() => () => {}),
  onReconnected: vi.fn(() => () => {}),
}));

// ── hooks ───────────────────────────────────────────────────────────────────
type LensCmd = { id: string; keys: string; action: () => void };
let _registeredCommands: LensCmd[] = [];
vi.mock('@/hooks/useLensCommand', () => ({
  useLensCommand: (cmds: LensCmd[]) => {
    _registeredCommands = cmds;
  },
}));
vi.mock('@/hooks/useTilePush', () => ({ useTilePush: () => {} }));
vi.mock('@/hooks/useLensDTUs', () => ({
  useLensDTUs: () => ({
    hyperDTUs: [], megaDTUs: [], regularDTUs: [], tierDistribution: {},
    publishToMarketplace: vi.fn(), isLoading: false, refetch: vi.fn(),
  }),
}));
const authState: { isAuthenticated: boolean; user: { username: string } | null } = {
  isAuthenticated: false,
  user: null,
};
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => authState }));
const runArtifactMutateAsync = vi.fn();
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({
  useRunArtifact: () => ({ mutateAsync: (...a: unknown[]) => runArtifactMutateAsync(...a) }),
}));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({ items: [{ id: 'conv-artifact-1' }] }),
}));
const oracleMutate = vi.fn();
vi.mock('@/hooks/useOracleSolve', () => ({
  useOracleSolve: () => ({ mutate: (...a: unknown[]) => oracleMutate(...a), isPending: false }),
}));
vi.mock('@/components/conkay/useConKayVoice', () => ({
  useConKayVoice: () => ({
    supported: false, listening: false, speaking: false, interim: '',
    usingServerStt: false, voiceUnavailable: false, ttsAmplitudeRef: { current: 0 }, speak: vi.fn(),
  }),
}));

// ── heavy / unrelated children ─────────────────────────────────────────────
vi.mock('react-virtuoso', () => ({
  // Mirrors the real list: items, then components.Footer (streaming preview /
  // thinking dots ride there) with the list's `context`.
  Virtuoso: ({ data, itemContent, components, context }: {
    data: unknown[];
    itemContent: (i: number, d: unknown) => React.ReactNode;
    components?: { Footer?: React.ComponentType<{ context?: unknown }> };
    context?: unknown;
  }) => {
    const Footer = components?.Footer;
    return (
      <div data-testid="virtuoso" data-virtuoso-scroller="true">
        {data.map((d, i) => (
          <div key={i}>{itemContent(i, d)}</div>
        ))}
        {Footer ? <Footer context={context} /> : null}
      </div>
    );
  },
}));
// framer-motion: render motion.* as the plain element and AnimatePresence as a
// passthrough, so exit animations (which never finish in jsdom) don't keep
// closed menus mounted.
vi.mock('framer-motion', () => {
  const MOTION_PROPS = new Set(['initial', 'animate', 'exit', 'transition', 'layout', 'whileHover', 'whileTap', 'variants']);
  const cache: Record<string, React.FC<Record<string, unknown>>> = {};
  const motion = new Proxy({}, {
    get: (_t, tag: string) => {
      if (!cache[tag]) {
        cache[tag] = function MotionStub({ children, ...rest }: Record<string, unknown>) {
          const clean: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(rest)) if (!MOTION_PROPS.has(k)) clean[k] = v;
          return React.createElement(tag, clean, children as React.ReactNode);
        };
      }
      return cache[tag];
    },
  });
  return {
    motion,
    AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  };
});
vi.mock('next/dynamic', () => ({
  default: () =>
    function DynamicStub({ open }: { open?: boolean }) {
      return open ? <div data-testid="agent-mode-panel">agent mode</div> : null;
    },
}));
vi.mock('next/image', () => ({
  // eslint-disable-next-line @next/next/no-img-element
  default: ({ alt, src }: { alt: string; src: string }) => <img alt={alt} src={src} />,
}));
vi.mock('@/components/conkay/ConKayBackdrop', () => ({ ConKayBackdrop: () => null }));
vi.mock('@/components/conkay/ConKayHud', () => ({ ConKayHud: () => null }));
vi.mock('@/components/conkay/SessionContextBadge', () => ({ SessionContextBadge: () => null }));
vi.mock('@/components/conkay/ConKayViz', () => ({ ConKayMessage: () => null }));
vi.mock('@/components/conkay/ConKayActionConfirm', () => ({ ConKayActionConfirm: () => null }));
vi.mock('@/components/conkay/ConKayCockpit', () => ({
  ConKayCockpit: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/byo-keys/BrainModePanel', () => ({ BrainModePanel: () => null }));
vi.mock('@/components/chat/HackerNewsReference', () => ({ HackerNewsReference: () => null }));
vi.mock('@/components/lens/ExternalReferenceLocale', () => ({ ExternalReferenceLocale: () => null }));
vi.mock('@/components/mobile/MobileTabBar', () => ({ MobileTabBar: () => null }));
vi.mock('@/components/lens/LensContextPanel', () => ({ LensContextPanel: () => null }));
vi.mock('@/components/artifact/ArtifactUploader', () => ({ ArtifactUploader: () => null }));
vi.mock('@/components/feedback/FeedbackWidget', () => ({ FeedbackWidget: () => null }));
vi.mock('@/components/dtu/DTUDetailView', () => ({
  DTUDetailView: ({ dtuId, onClose, onNavigate }: { dtuId: string; onClose: () => void; onNavigate: (id: string) => void }) => (
    <div data-testid="dtu-detail">
      dtu:{dtuId}
      <button onClick={() => onNavigate('dtu-next')}>dtu-navigate</button>
      <button onClick={onClose}>dtu-close</button>
    </div>
  ),
}));
vi.mock('@/components/chat/MessageRenderer', () => ({
  default: ({ content }: { content: string }) => <div data-testid="message-renderer">{content}</div>,
}));
vi.mock('@/components/chat/OracleResponse', () => ({
  default: ({ response, onOpenDTU }: { response: { answer: string }; onOpenDTU: (id: string) => void }) => (
    <div data-testid="oracle-response">
      oracle:{response.answer}
      <button onClick={() => onOpenDTU('dtu-oracle')}>open-oracle-dtu</button>
    </div>
  ),
}));
vi.mock('@/components/chat/ToolCallCard', () => ({
  ToolCallCard: ({ call }: { call: { tool: string } }) => <div data-testid="tool-call-card">{call.tool}</div>,
}));
vi.mock('@/components/chat/ComputeBadge', () => ({ default: () => <div data-testid="compute-badge" /> }));
vi.mock('@/components/chat/CitationChips', () => ({ default: () => <div data-testid="citation-chips" /> }));
vi.mock('@/components/chat/AnonNudge', () => ({
  default: ({ onDismiss }: { onDismiss: () => void }) => (
    <div data-testid="anon-nudge">
      <button onClick={onDismiss}>dismiss-nudge</button>
    </div>
  ),
}));
vi.mock('@/components/chat/BYOKeyDrawer', () => ({
  default: ({ open }: { open: boolean }) => (open ? <div data-testid="byo-drawer" /> : null),
}));
vi.mock('@/components/chat/ReasoningIndicator', () => ({
  ReasoningIndicator: ({ sessionId }: { sessionId: string }) => <div data-testid="reasoning">{sessionId}</div>,
}));
vi.mock('@/components/chat/MessageContinuationMarker', () => ({
  MessageContinuationMarker: () => <div data-testid="continuation-marker" />,
}));
vi.mock('@/components/chat/AtlasOverlay', () => ({ default: () => null }));
vi.mock('@/components/chat/ProjectsPanel', () => ({
  default: ({ open, onClose, onSelectProject }: { open: boolean; onClose: () => void; onSelectProject: (p: unknown) => void }) =>
    open ? (
      <div data-testid="projects-panel">
        <button onClick={() => onSelectProject({ id: 'p1', name: 'Thesis research' })}>pick-project</button>
        <button onClick={onClose}>close-projects</button>
      </div>
    ) : null,
}));
vi.mock('@/components/chat/PromptsLibrary', () => ({
  default: ({ open, onInsert, onClose }: { open: boolean; onInsert: (c: string) => void; onClose: () => void }) =>
    open ? (
      <div data-testid="prompts-panel">
        <button onClick={() => onInsert('Summarize this paper')}>insert-prompt</button>
        <button onClick={onClose}>close-prompts</button>
      </div>
    ) : null,
}));
vi.mock('@/components/chat/ThreadSearchOverlay', () => ({
  default: ({ open, onSelect, onClose }: { open: boolean; onSelect: (id: string) => void; onClose: () => void }) =>
    open ? (
      <div data-testid="thread-search">
        <button onClick={() => onSelect('conv-b')}>select-thread</button>
        <button onClick={onClose}>close-thread-search</button>
      </div>
    ) : null,
}));
vi.mock('@/components/chat/ScheduledTasksPanel', () => ({
  default: ({ open, onClose }: { open: boolean; onClose: () => void }) =>
    open ? (
      <div data-testid="scheduled-panel">
        <button onClick={onClose}>close-scheduled</button>
      </div>
    ) : null,
}));
vi.mock('@/components/chat/ChatStudioPanel', () => ({
  default: ({
    open, onClose, onInsert, onActivateAssistant, messages,
  }: {
    open: boolean; onClose: () => void; onInsert: (t: string) => void;
    onActivateAssistant: (a: unknown) => void; messages: unknown[];
  }) =>
    open ? (
      <div data-testid="studio-panel">
        studio-msgs:{messages.length}
        <button onClick={() => onInsert('canvas text')}>studio-insert</button>
        <button
          onClick={() =>
            onActivateAssistant({ id: 'g1', name: 'Grant Writer', description: '', instructions: 'Write grants.', model: 'deep' })
          }
        >
          activate-gpt
        </button>
        <button onClick={onClose}>close-studio</button>
      </div>
    ) : null,
}));
vi.mock('@/components/chat/ChatModePanels', () => ({
  WelcomePanel: () => null, AssistPanel: () => null, ExplorePanel: () => null,
  ConnectPanel: () => null, ModeSelector: () => null, ChatPanel: () => null,
}));
vi.mock('@/components/chat/ChatRouteOverlay', () => ({ default: () => null }));
vi.mock('@/components/chat/ContextOverlay', () => ({
  ContextOverlay: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) =>
    isOpen ? (
      <div data-testid="context-overlay">
        <button onClick={onClose}>close-context</button>
      </div>
    ) : null,
}));
vi.mock('@/components/chat/ForgeCard', () => ({ default: () => null }));
vi.mock('@/components/chat/FoundationCard', () => ({ default: () => null }));
vi.mock('@/components/chat/SessionSidebar', () => ({
  SessionSidebar: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) =>
    isOpen ? (
      <div data-testid="session-sidebar">
        <button onClick={onClose}>close-session</button>
      </div>
    ) : null,
}));
vi.mock('@/components/chat/InitiativeChip', () => ({
  InitiativeChip: ({
    initiative, onDismiss, onRespond, onAction,
  }: {
    initiative: { id: string; message: string };
    onDismiss: (id: string) => void; onRespond: (id: string) => void;
    onAction: (id: string, a: string, p?: Record<string, unknown>) => void;
  }) => (
    <div data-testid="initiative-chip">
      {initiative.message}
      <button onClick={() => onDismiss(initiative.id)}>init-dismiss</button>
      <button onClick={() => onRespond(initiative.id)}>init-respond</button>
      <button onClick={() => onAction(initiative.id, 'snooze', { minutes: 5 })}>init-action</button>
    </div>
  ),
}));
vi.mock('@/components/chat/ChatSystemsDrawer', () => ({
  ChatSystemsDrawer: ({ open, onClose }: { open: boolean; onClose: () => void }) =>
    open ? (
      <div data-testid="systems-drawer">
        <button onClick={onClose}>close-systems</button>
      </div>
    ) : null,
}));
vi.mock('@/components/chat/ChatToolsDrawer', () => ({
  ChatToolsDrawer: ({
    open, onClose, onChatAction, chatActionRunning,
    threadSummarizeResult, participantAnalysisResult, topicDetectionResult,
    onClearThreadSummarize, onClearParticipantAnalysis, onClearTopicDetection,
  }: {
    open: boolean; onClose: () => void; onChatAction: (a: string) => void; chatActionRunning: string | null;
    threadSummarizeResult: unknown; participantAnalysisResult: unknown; topicDetectionResult: unknown;
    onClearThreadSummarize: () => void; onClearParticipantAnalysis: () => void; onClearTopicDetection: () => void;
  }) =>
    open ? (
      <div data-testid="tools-drawer">
        <span data-testid="tools-running">{chatActionRunning ?? 'idle'}</span>
        <button onClick={() => onChatAction('threadSummarize')}>run-summarize</button>
        <button onClick={() => onChatAction('participantAnalysis')}>run-participants</button>
        <button onClick={() => onChatAction('topicDetection')}>run-topics</button>
        <pre data-testid="summarize-result">{JSON.stringify(threadSummarizeResult)}</pre>
        <pre data-testid="participants-result">{JSON.stringify(participantAnalysisResult)}</pre>
        <pre data-testid="topics-result">{JSON.stringify(topicDetectionResult)}</pre>
        <button onClick={onClearThreadSummarize}>clear-summarize</button>
        <button onClick={onClearParticipantAnalysis}>clear-participants</button>
        <button onClick={onClearTopicDetection}>clear-topics</button>
        <button onClick={onClose}>close-tools</button>
      </div>
    ) : null,
}));
vi.mock('@/components/chat/ChatWorkspaceMenu', () => ({
  ChatWorkspaceMenu: (p: Record<string, () => void>) => (
    <div data-testid="workspace-menu">
      <button onClick={p.onViewContext}>ws-context</button>
      <button onClick={p.onToolPalette}>ws-palette</button>
      <button onClick={p.onSearchChats}>ws-search</button>
      <button onClick={p.onProjects}>ws-projects</button>
      <button onClick={p.onPrompts}>ws-prompts</button>
      <button onClick={p.onSchedule}>ws-schedule</button>
      <button onClick={p.onStudio}>ws-studio</button>
      <button onClick={p.onToggleAnalysis}>ws-analysis</button>
      <button onClick={p.onToggleSystems}>ws-systems</button>
      <button onClick={p.onToggleInitiativesPaused}>ws-pause</button>
    </div>
  ),
}));
vi.mock('@/components/chat/ChatHandoffMenu', () => ({
  ChatHandoffMenu: ({ onNote }: { onNote: (t: string) => void }) => (
    <button onClick={() => onNote('Handed off to mail draft.')}>handoff</button>
  ),
}));
vi.mock('@/components/chat/ToolTraceBlock', () => ({
  ToolTraceBlock: ({ trace }: { trace: { domain: string; action: string } }) => (
    <div data-testid="tool-trace">{`${trace.domain}.${trace.action}`}</div>
  ),
}));
vi.mock('@/components/chat/AssistantMoodChip', () => ({ AssistantMoodChip: () => null }));
vi.mock('@/components/chat/ToolPalette', () => ({
  ToolPalette: ({ open, onClose, onRunResult }: { open: boolean; onClose: () => void; onRunResult: (e: unknown, r: unknown) => void }) =>
    open ? (
      <div data-testid="tool-palette">
        <button onClick={() => onRunResult({ domain: 'math', action: 'solve' }, { x: 2 })}>palette-run</button>
        <button onClick={onClose}>close-palette</button>
      </div>
    ) : null,
}));
vi.mock('@/components/common/SafeCard', () => ({
  SafeCard: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { ChatWorkspacePanel } from '@/components/chat/ChatWorkspacePanel';
import { useUIStore } from '@/store/ui';

const CONV_KEY = 'concord_chat_conversations';
const SESSION_KEY = 'concord_chat_session';
const MSGS_PREFIX = 'concord_chat_msgs_';

type FetchHandler = (url: string, init?: RequestInit) => Promise<unknown>;
let fetchHandler: FetchHandler;

function jsonResponse(body: unknown, ok = true) {
  return {
    ok,
    headers: { get: () => 'application/json' },
    json: async () => body,
  };
}

function sseResponse(events: Array<Record<string, unknown>>) {
  const enc = new TextEncoder();
  const chunks = events.map((e) => enc.encode(`data: ${JSON.stringify(e)}\n`));
  // one malformed line too — must be skipped, not crash the stream
  chunks.splice(1, 0, enc.encode('data: {not json}\nignored line\n'));
  let i = 0;
  return {
    ok: true,
    headers: { get: () => 'text/event-stream' },
    body: {
      getReader: () => ({
        read: async () => (i < chunks.length ? { done: false, value: chunks[i++] } : { done: true, value: undefined }),
        cancel: vi.fn(),
      }),
    },
  };
}

function seedConversations(
  convs: Array<{ id: string; title: string; lastMessage?: string; messageCount?: number; updatedAt?: string; lensContext?: string }>,
) {
  window.localStorage.setItem(
    CONV_KEY,
    JSON.stringify(
      convs.map((c) => ({
        lastMessage: '',
        messageCount: 0,
        updatedAt: '2026-10-01T10:00:00Z',
        ...c,
      })),
    ),
  );
}

function seedMessages(sessionId: string, msgs: Array<Record<string, unknown>>) {
  window.localStorage.setItem(MSGS_PREFIX + sessionId, JSON.stringify(msgs));
}

function renderPanel() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const onActiveChange = vi.fn();
  const utils = render(
    <QueryClientProvider client={qc}>
      <ChatWorkspacePanel active="chat" onActiveChange={onActiveChange} />
    </QueryClientProvider>,
  );
  return { ...utils, qc, onActiveChange };
}

/** The message log — conversation-drawer rows repeat last-message text, so
 *  thread assertions are scoped here. */
function thread(): HTMLElement {
  return screen.getByRole('log');
}

const clipboardWrite = vi.fn(async (_t: string) => {});

beforeEach(() => {
  window.localStorage.clear();
  window.history.pushState({}, '', '/lenses/chat');
  authState.isAuthenticated = false;
  authState.user = null;
  _registeredCommands = [];
  for (const k of Object.keys(eventHandlers)) delete eventHandlers[k];

  apiGet.mockReset().mockImplementation(async (url: string) => {
    if (url === '/api/initiative/settings') return { data: { settings: { disabled: false } } };
    if (url === '/api/initiative/pending') return { data: { pending: [] } };
    return { data: {} };
  });
  apiPost.mockReset().mockResolvedValue({ data: {} });
  apiPut.mockReset().mockResolvedValue({ data: {} });
  apiPatch.mockReset().mockResolvedValue({ data: { ok: true } });
  feedbackFn.mockReset().mockResolvedValue({ data: {} });
  forgeFn.mockReset().mockResolvedValue({ data: { dtu: { id: 'dtu-9', title: 'Forged insight' } } });
  vi.mocked(lensRun).mockReset().mockResolvedValue({ data: { ok: true, result: {} } });
  lensDeleteFn.mockReset().mockResolvedValue({ data: {} });
  apiDelete.mockReset().mockResolvedValue({ data: {} });
  cogStatusFn.mockReset().mockResolvedValue({ data: { llm: { enabled: true } } });
  runArtifactMutateAsync.mockReset();
  oracleMutate.mockReset();

  fetchHandler = async (url: string) => {
    if (url.startsWith('/api/chat/sessions')) return jsonResponse({ ok: false });
    if (url.startsWith('/api/chat/messages')) return jsonResponse({ ok: false });
    if (url === '/api/chat/stream') {
      return sseResponse([{ chunk: 'Hello ' }, { chunk: 'there!' }, { done: true, out: { refs: [] } }]);
    }
    return jsonResponse({});
  };
  // Real network I/O always resolves on a later macrotask (never inside the
  // same microtask burst as the render that issued it) — model that, so React
  // commits the render + effects the send triggered before the reply lands.
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) =>
      new Promise((r) => setTimeout(r, 5)).then(() => fetchHandler(url, init)),
    ),
  );

  clipboardWrite.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: clipboardWrite }, configurable: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// The pin reads the store (the toast surface itself lives in AppShell):
// a success toast appears after Copy on an assistant message and on a
// user message; a rejected write keeps the existing error toast.
describe('FIX-chat-012 copy confirmation', () => {
  // The toast store is module-level: clear it between tests so one test's
  // success toast cannot leak into the next test's assertions.
  beforeEach(() => { useUIStore.setState({ toasts: [] }); });

  function seedThread() {
    seedConversations([{ id: 's1', title: 'Copy check', messageCount: 2 }]);
    window.localStorage.setItem(SESSION_KEY, 's1');
    seedMessages('s1', [
      { id: 'm1', role: 'user', content: 'What is a DTU?', createdAt: '2026-12-08T10:00:00Z' },
      { id: 'm2', role: 'assistant', content: 'A deterministic task unit.', createdAt: '2026-12-08T10:00:01Z' },
    ]);
  }
  const toasts = () => useUIStore.getState().toasts;

  it('Copy on an assistant message toasts Copied to clipboard', async () => {
    seedThread();
    renderPanel();
    expect(await within(thread()).findByText('A deterministic task unit.')).toBeInTheDocument();
    const buttons = screen.getAllByLabelText('Copy message');
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1]);
    await waitFor(() => expect(clipboardWrite).toHaveBeenCalledWith('A deterministic task unit.'));
    await waitFor(() => expect(toasts().some((t) => t.type === 'success' && t.message === 'Copied to clipboard.')).toBe(true));
  });

  it('Copy on a user message toasts Copied to clipboard', async () => {
    seedThread();
    renderPanel();
    expect(await within(thread()).findByText('What is a DTU?')).toBeInTheDocument();
    fireEvent.click(screen.getAllByLabelText('Copy message')[0]);
    await waitFor(() => expect(clipboardWrite).toHaveBeenCalledWith('What is a DTU?'));
    await waitFor(() => expect(toasts().some((t) => t.type === 'success' && t.message === 'Copied to clipboard.')).toBe(true));
  });

  it('a refused clipboard write keeps the error toast and adds no success toast', async () => {
    clipboardWrite.mockRejectedValue(new Error('denied'));
    seedThread();
    renderPanel();
    expect(await within(thread()).findByText('A deterministic task unit.')).toBeInTheDocument();
    fireEvent.click(screen.getAllByLabelText('Copy message')[1]);
    await waitFor(() => expect(toasts().some((t) => t.type === 'error' && /Copy failed/.test(t.message))).toBe(true));
    expect(toasts().some((t) => t.type === 'success')).toBe(false);
  });
});
