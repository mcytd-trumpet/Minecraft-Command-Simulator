/**
 * AI 助手面板。
 *
 * 页面版这块是 React + Electron IPC：设置存 safeStorage，请求由主进程发，流式增量用 IPC 推回来。
 * 安卓上没有主进程，也没有子进程，所以这里把「怎么问」全留在引擎侧（系统提示词、历史、拼请求体
 * 都是仓库里现成的 src/ai/*），只把「发出去」这一件事交给 Kotlin：面板返回一条 HttpCall，
 * Kotlin 用 HttpURLConnection 发，再把 delta / done / fail 喂回来。
 *
 * 提示词只有一份，两套界面问出来的问题一字不差。
 */
import { splitReply } from '../../ai/blocks.ts';
import { buildRequest, parseChat, serializeChat, type AiMessage, type ChatMessage } from '../../ai/messages.ts';
import { buildSystemPrompt } from '../../ai/prompt.ts';
import { fromBase64, toBase64 } from './base64.ts';
import { f, flag, str, type Block, type Field, type Form, type Panel, type PanelData, type Reply, type Tone } from './types.ts';

const encoder = () => new TextEncoder();
const decoder = () => new TextDecoder();

const API_DEFAULT = 'https://api.openai.com/v1';
const MODEL_DEFAULT = 'gpt-4o-mini';
const CHAT_NAME = '对话.mcchat';

interface Settings {
    enabled: boolean;
    backend: string;
    baseUrl: string;
    model: string;
    key: string;
    includeScript: boolean;
    /** 后端是 ACP 时只留个说明：安卓上没有子进程。 */
    acpCommand: string;
    /** 设置区是不是展开的：记下来，重开面板不用每次再收一遍。 */
    settingsOpen: boolean;
}

const defaults = (): Settings => ({
    enabled: false,
    backend: 'api',
    baseUrl: API_DEFAULT,
    model: MODEL_DEFAULT,
    key: '',
    includeScript: true,
    acpCommand: '',
    settingsOpen: true,
});

let settings: Settings = defaults();
let messages: ChatMessage[] = [];
let stream: { id: string; text: string } | null = null;
let note: { tone: Tone; text: string } | null = null;
/** 编辑器里的脚本与诊断，Kotlin 每次调用都送一份进来（用户随时在改）。 */
let script = '';
let diagnostics: { line: number; message: string }[] = [];
let counter = 0;
let hydrated = false;
let storedJson = '';

/** 设置变了才回传 store：Kotlin 那边每收到一次就写一次盘。 */
function storeIfChanged(): string | undefined {
    const json = JSON.stringify(settings);
    if (json === storedJson) return undefined;
    storedJson = json;
    return json;
}

function loadStore(text: string): void {
    try {
        const raw = JSON.parse(text) as Partial<Settings>;
        settings = { ...defaults(), ...raw, backend: raw.backend === 'acp' ? 'acp' : 'api' };
        storedJson = JSON.stringify(settings);
    } catch {
        // 存坏了就用默认值，不拦着用户改。
    }
}

function ingest(data?: PanelData): void {
    if (!data) return;
    if (typeof data.script === 'string') script = data.script;
    const list = data.diagnostics;
    diagnostics = Array.isArray(list)
        ? (list as { line?: unknown; message?: unknown }[])
              .filter((d) => typeof d?.line === 'number' && typeof d?.message === 'string')
              .map((d) => ({ line: d.line as number, message: d.message as string }))
        : [];
    if (!hydrated && typeof data.store === 'string' && data.store.length > 2) loadStore(data.store);
    hydrated = true;
}

/** 表单是唯一的状态来源：用户改了哪个格子，就在下一次调用时变成设置。 */
function sync(form: Form): void {
    settings = {
        enabled: flag(form, 'enabled', settings.enabled),
        backend: str(form, 'backend', settings.backend) === 'acp' ? 'acp' : 'api',
        baseUrl: str(form, 'baseUrl', settings.baseUrl),
        model: str(form, 'model', settings.model),
        key: str(form, 'key', settings.key),
        includeScript: flag(form, 'includeScript', settings.includeScript),
        acpCommand: str(form, 'acpCommand', settings.acpCommand),
        settingsOpen: flag(form, 'showSettings', settings.settingsOpen),
    };
}

const endpoint = (base: string): string => {
    const b = base.trim().replace(/\/+$/, '');
    if (!b) return '';
    return /\/chat\/completions$/.test(b) ? b : `${b}/chat/completions`;
};

const requestId = (kind: string): string => `${kind}-${++counter}`;

function call(id: string, url: string, body: AiMessage[], streamed: boolean): Reply['request'] {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (settings.key.trim()) headers['Authorization'] = `Bearer ${settings.key.trim()}`;
    return {
        id,
        url,
        headers,
        body: JSON.stringify({ model: settings.model.trim() || MODEL_DEFAULT, messages: body, stream: streamed, temperature: 0.2 }),
        stream: streamed,
    };
}

const short = (s: string): string => (s.length > 60 ? `${s.slice(0, 60)}…` : s).replace(/\s+/g, ' ');

/** 正在流式回答的那条消息的定位键（历史消息用 `#<下标>`）。 */
const LIVE = 'live';

/* ------------------------------------------------------------------ 视图 */

function settingsFields(): Field[] {
    const fields: Field[] = [
        f('enabled', '启用 AI', settings.enabled ? '1' : '0', 'check'),
        f('backend', '后端', settings.backend, 'select', {
            options: [
                { value: 'api', label: 'HTTP API' },
                { value: 'acp', label: 'ACP 代理' },
            ],
        }),
    ];
    if (settings.backend === 'acp') {
        fields.push(f('acpCommand', '启动命令', settings.acpCommand, 'text', { hint: 'agent 可执行文件' }));
        return fields;
    }
    fields.push(
        f('baseUrl', '接口地址', settings.baseUrl, 'text', { hint: '…/v1', wide: true }),
        f('model', '模型', settings.model),
        f('key', '密钥', settings.key, 'secret', { hint: settings.key ? '已保存' : '本地服务可留空' }),
        f('includeScript', '随问题发送整份脚本', settings.includeScript ? '1' : '0', 'check'),
    );
    return fields;
}

/** 一条助手回复：正文按代码围栏拆开，代码块单独一排按钮。[key] 用来定位这条消息，[label] 是标题。 */
function replyBlocks(m: ChatMessage, key: string, label: string, out: Block[]): void {
    // 只数代码块：编号要和 codeAction 里 `splitReply(...).filter(code)` 的下标一致，
    // 把正文段也数进去的话「插入」会找不到那块。
    let codeIndex = 0;
    let titled = false;
    for (const part of splitReply(m.content)) {
        if (part.kind === 'text') {
            out.push({ kind: 'text', title: titled ? undefined : label, value: part.text, mono: false, wrap: true });
            titled = true;
            continue;
        }
        const n = codeIndex++;
        out.push({ kind: 'text', title: titled ? (part.lang ? `代码 · ${part.lang}` : '代码') : `${label} · ${part.lang || '代码'}`, value: part.text });
        titled = true;
        out.push({
            kind: 'actions',
            items: [
                { key: `code.${key}.${n}.copy`, label: '复制' },
                { key: `code.${key}.${n}.insert`, label: '插入脚本末尾', primary: true, enabled: !part.open },
            ],
        });
    }
    if (!m.content.trim()) out.push({ kind: 'note', tone: 'muted', text: '（空回复）' });
}

function view(form: Form): Reply {
    sync(form);
    const showSettings = flag(form, 'showSettings', settings.settingsOpen);
    const input = str(form, 'input');
    const blocks: Block[] = [];

    blocks.push({
        kind: 'actions',
        items: [
            { key: 'toggleSettings', label: showSettings ? '收起设置' : '设置', active: showSettings, primary: showSettings },
            { key: 'newChat', label: '新建对话', enabled: messages.length > 0 },
            { key: 'chatSave', label: '保存对话', enabled: messages.length > 0 },
            { key: 'chatOpen', label: '打开对话' },
            { key: 'copyPrompt', label: '复制提示词' },
        ],
    });

    if (note) blocks.push({ kind: 'note', tone: note.tone, text: note.text });

    if (showSettings) {
        blocks.push({ kind: 'section', title: '设置' }, { kind: 'form', fields: settingsFields() });
        if (settings.backend === 'acp') {
            blocks.push({
                kind: 'note',
                tone: 'warn',
                text: '安卓上跑不了 ACP：它要启动一个 agent 子进程，APK 里没有 Node，也没有进程权限。想用 ACP 请在桌面版里用；这边只保留 HTTP API。',
            });
        } else {
            blocks.push({
                kind: 'actions',
                items: [
                    { key: 'test', label: '测试连接', primary: true },
                    { key: 'clearKey', label: '清除密钥', enabled: settings.key.length > 0 },
                ],
            });
            blocks.push({
                kind: 'note',
                tone: 'muted',
                text: '密钥存在应用私有目录里（不进系统备份）。http:// 只允许 localhost，本机跑模型服务时用 127.0.0.1。',
            });
        }
        if (!settings.enabled) blocks.push({ kind: 'note', tone: 'muted', text: '还没启用：勾上「启用 AI」并保存才能提问。' });
    }

    blocks.push({ kind: 'section', title: `对话${messages.length ? ` · ${messages.length} 条` : ''}` });
    if (!messages.length && !stream) {
        blocks.push({ kind: 'note', tone: 'muted', text: '还没有对话。直接问下面这句话，助手会把整份脚本和诊断一起带上。' });
    }
    messages.forEach((m, i) => {
        if (m.role === 'user') {
            blocks.push({ kind: 'text', title: '你', value: m.content, mono: false, wrap: true });
        } else {
            replyBlocks(m, `#${i}`, '助手', blocks);
        }
    });
    if (stream) {
        blocks.push({ kind: 'note', tone: 'muted', text: '正在回答…' });
        replyBlocks({ role: 'assistant', content: stream.text || '…' }, LIVE, '助手（进行中）', blocks);
    }

    blocks.push({ kind: 'section', title: '对话文件' });
    blocks.push({ kind: 'form', fields: [f('chatName', '文件名', str(form, 'chatName', CHAT_NAME))] });
    if (!showSettings && messages.length) {
        blocks.push({
            kind: 'note',
            tone: 'muted',
            text: `上下文：${settings.includeScript ? '整份脚本' : '不带脚本'}${diagnostics.length ? ` · ${diagnostics.length} 条诊断` : ''} · 模型 ${settings.model || MODEL_DEFAULT}`,
        });
    }

    // 输入区钉在面板底部：对话是往下长的，输入框跟着滚走就没法用了。
    const fixed: Block[] = [
        { kind: 'form', fields: [f('input', '', input, 'text', { rows: 2, hint: '问点什么…' })] },
        {
            kind: 'actions',
            items: stream
                ? [{ key: 'stop', label: '停止', primary: true }]
                : [{ key: 'send', label: '发送', primary: true, enabled: settings.enabled && input.trim().length > 0 }],
        },
    ];

    const store = storeIfChanged();
    return {
        view: { id: 'ai', title: 'AI 助手', blocks, fixed },
        ...(store ? { store } : {}),
    };
}

/* ------------------------------------------------------------------ 动作 */

function start(form: Form): Reply {
    const input = str(form, 'input').trim();
    if (!input) {
        note = { tone: 'bad', text: '先写一句问题。' };
        return view(form);
    }
    if (settings.backend === 'acp') {
        note = { tone: 'bad', text: '安卓上没有 ACP 后端，请改用 HTTP API。' };
        return view(form);
    }
    const url = endpoint(settings.baseUrl);
    if (!url || !/^https?:\/\//.test(url)) {
        note = { tone: 'bad', text: '接口地址要以 http:// 或 https:// 开头。' };
        return view(form);
    }
    if (!settings.enabled) {
        note = { tone: 'bad', text: '先勾上「启用 AI」。' };
        return view(form);
    }
    const next: ChatMessage = { role: 'user', content: input };
    const body = buildRequest(messages, next, {
        language: 'zh',
        script: settings.includeScript ? script : undefined,
        diagnostics,
    });
    const id = requestId('chat');
    messages = [...messages, next];
    stream = { id, text: '' };
    note = null;
    const reply = view({ ...form, input: '' });
    return { ...reply, request: call(id, url, body, true), formPatch: { input: '' } };
}

function test(form: Form): Reply {
    const url = endpoint(settings.baseUrl);
    if (!url || !/^https?:\/\//.test(url)) {
        note = { tone: 'bad', text: '接口地址要以 http:// 或 https:// 开头。' };
        return view(form);
    }
    const id = requestId('test');
    note = { tone: 'muted', text: '正在测试…' };
    const reply = view(form);
    return { ...reply, request: call(id, url, [{ role: 'user', content: 'Reply with OK.' }], false) };
}

function stop(form: Form): Reply {
    const current = stream;
    stream = null;
    note = { tone: 'muted', text: '已停止' };
    if (current?.text.trim()) messages = [...messages, { role: 'assistant', content: `${current.text}\n\n（已停止）` }];
    const reply = view(form);
    return current ? { ...reply, cancel: current.id } : reply;
}

/** 代码块的「复制」与「插入脚本末尾」。 */
function codeAction(form: Form, action: string): Reply | null {
    const m = /^code\.([^.]*)\.(\d+)\.(copy|insert)$/.exec(action);
    if (!m) return null;
    const key = m[1];
    const index = Number(m[2]);
    const source = key === LIVE ? (stream?.text ?? null) : (messages[Number(key.slice(1))]?.content ?? null);
    if (source === null) return view(form);
    const code = splitReply(source).filter((s) => s.kind === 'code')[index]?.text ?? null;
    if (code === null) {
        note = { tone: 'bad', text: '这个代码块已经不在了，重新问一次。' };
        return view(form);
    }
    if (m[3] === 'copy') {
        note = { tone: 'ok', text: '已复制' };
        return { ...view(form), clipboard: code };
    }
    note = { tone: 'ok', text: `已插入 ${code.split('\n').length} 行` };
    return { ...view(form), insert: code };
}

/* ------------------------------------------------------------------ 面板 */

export const aiPanel: Panel = {
    id: 'ai',
    title: 'AI 助手',
    view(form: Form, data?: PanelData): Reply {
        ingest(data);
        return view(form);
    },
};

export function aiAction(form: Form, action: string, data?: Record<string, unknown>): Reply {
    ingest(data);
    sync(form);

    if (action.startsWith('code.')) return codeAction(form, action) ?? view(form);
    switch (action) {
        case 'reset':
            resetAiPanel();
            return view({});
        case 'toggleSettings': {
            const next = flag(form, 'showSettings', settings.settingsOpen) ? '0' : '1';
            const reply = view({ ...form, showSettings: next });
            return { ...reply, formPatch: { showSettings: next } };
        }
        case 'send':
            return start(form);
        case 'stop':
            return stop(form);
        case 'test':
            return test(form);
        case 'clearKey':
            settings = { ...settings, key: '' };
            note = { tone: 'ok', text: '密钥已清除' };
            return { ...view({ ...form, key: '' }), formPatch: { key: '' } };
        case 'newChat':
            messages = [];
            stream = null;
            note = null;
            return view(form);
        case 'copyPrompt':
            note = { tone: 'ok', text: '提示词已复制' };
            return {
                ...view(form),
                clipboard: buildSystemPrompt('zh', { script, diagnostics }),
            };
        case 'chatSave': {
            if (!messages.length) {
                note = { tone: 'bad', text: '还没有对话可以保存。' };
                return view(form);
            }
            const name = str(form, 'chatName', CHAT_NAME).trim() || CHAT_NAME;
            const bytes = encoder().encode(serializeChat(messages));
            return { ...view(form), save: { name: name.endsWith('.mcchat') ? name : `${name}.mcchat`, base64: toBase64(bytes) } };
        }
        case 'chatOpen':
            return { ...view(form), open: 'chat', openAction: 'chatLoaded' };
        case 'chatLoaded': {
            const b64 = typeof data?.base64 === 'string' ? data.base64 : '';
            const name = typeof data?.name === 'string' ? data.name : '对话';
            if (!b64) {
                note = { tone: 'bad', text: '没有读到文件内容。' };
                return view(form);
            }
            try {
                messages = parseChat(decoder().decode(fromBase64(b64)));
                stream = null;
                note = { tone: 'ok', text: `已打开 ${name}（${messages.length} 条）` };
            } catch (e) {
                note = { tone: 'bad', text: e instanceof Error ? e.message : String(e) };
            }
            return view(form);
        }
        case 'delta':
        case 'done':
        case 'fail': {
            const id = typeof data?.id === 'string' ? data.id : '';
            const text = typeof data?.text === 'string' ? data.text : '';
            if (id.startsWith('test-') || (action === 'fail' && !stream)) {
                note = action === 'fail'
                    ? { tone: 'bad', text: text || '请求失败' }
                    : { tone: 'ok', text: `连接正常${text ? `：${short(text)}` : ''}` };
                return view(form);
            }
            if (!stream || stream.id !== id) return view(form);
            if (action === 'delta') {
                stream = { id, text: stream.text + text };
                return view(form);
            }
            if (action === 'done') {
                messages = [...messages, { role: 'assistant', content: text.trim() || stream.text }];
                stream = null;
                note = null;
                return view(form);
            }
            const partial = stream.text;
            if (partial.trim()) messages = [...messages, { role: 'assistant', content: `${partial}\n\n（请求失败）` }];
            stream = null;
            note = { tone: 'bad', text: text || '请求失败' };
            return view(form);
        }
        default:
            return view(form);
    }
}

/** 给冒烟测试用：把面板状态清干净。 */
export function resetAiPanel(): void {
    settings = defaults();
    messages = [];
    stream = null;
    note = null;
    script = '';
    diagnostics = [];
    hydrated = false;
    storedJson = '';
}
