/**
 * Android hook for `window.desktop`.
 *
 * The desktop build gets its `DesktopApi` from the Electron preload. Inside the Android shell
 * there is only `window.MCSimNative` (see app/src/main/java/com/guantou/mcsim/Bridge.java), and
 * since 0.11.0 `desktop.ts` reads `window.desktop` as-is. This module installs an implementation
 * backed by that bridge. It is imported first in `main.tsx` so `window.desktop` is in place
 * before `desktop.ts` snapshots it.
 *
 * 0.11.0's DesktopApi also carries project folders, build, resource packs, ACP and the NetEase
 * importer. Those need a Node child process / folder RPC the Android bridge does not have, so
 * they answer with the same "not on Android" result the old shell used; the rest of the UI
 * (scripts, simulation, panels, AI over HTTP) works exactly like on the desktop.
 */
import ResizeObserverPolyfill from 'resize-observer-polyfill';
import type {
    AiEvent,
    AiMessage,
    AiSettings,
    DesktopApi,
    FileResult,
    ImporterStatus,
    PackStatus,
} from './desktop.ts';

/* ------------------------------------------------------------------ old WebView polyfills */

function installPolyfills(): void {
    const w = window as unknown as Record<string, unknown>;
    if (typeof w.ResizeObserver === 'undefined') w.ResizeObserver = ResizeObserverPolyfill;

    if (typeof w.queueMicrotask === 'undefined') {
        w.queueMicrotask = (fn: () => void) => {
            Promise.resolve().then(fn);
        };
    }

    type CryptoLike = { getRandomValues?: (a: Uint8Array) => Uint8Array; randomUUID?: () => string };
    const cryptoObj = (w.crypto ?? {}) as CryptoLike;
    if (!cryptoObj.randomUUID) {
        cryptoObj.randomUUID = () => {
            const bytes = new Uint8Array(16);
            if (cryptoObj.getRandomValues) cryptoObj.getRandomValues(bytes);
            else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
            bytes[6] = (bytes[6] & 0x0f) | 0x40;
            bytes[8] = (bytes[8] & 0x3f) | 0x80;
            const hex = Array.prototype.map.call(bytes, (b: number) => b.toString(16).padStart(2, '0')).join('');
            return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
        };
        if (!w.crypto) w.crypto = cryptoObj;
    }
}

/* ------------------------------------------------------------------ text helpers */

function decodeText(raw: string): { text: string; eol: 'lf' | 'crlf' } {
    let text = raw;
    let eol: 'lf' | 'crlf' = 'lf';
    if (text.includes('\r\n')) {
        eol = 'crlf';
        text = text.replace(/\r\n/g, '\n');
    }
    text = text.replace(/\r/g, '\n').replace(/^\uFEFF/, '');
    return { text, eol };
}

const encodeText = (text: string, eol: 'lf' | 'crlf') => (eol === 'crlf' ? text.replace(/\n/g, '\r\n') : text);

function base64ToBytes(base64: string): Uint8Array {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

/* ------------------------------------------------------------------ native bridge */

type NativeBridge = { invoke(id: number, method: string, argsJson: string): void };

type Pending = {
    resolve: (value: unknown) => void;
    reject: (error: Error) => void;
    timer: number;
};

const native = (window as unknown as { MCSimNative?: NativeBridge }).MCSimNative;

const NOT_ON_ANDROID = '安卓版不支持这个功能，请在桌面版使用。';
const NO_PROJECT = '安卓版不支持项目文件夹模式，请直接打开 .mcsim 文件。';

function installNativeApi(bridge: NativeBridge): DesktopApi {
    let sequence = 0;
    const pendingCalls = new Map<number, Pending>();
    const listeners = new Map<string, Set<(payload: unknown) => void>>();
    let externalQueue: FileResult[] = [];
    let externalSubs = new Set<(path: string) => void>();
    let dirty = false;
    let dirtyName = '';
    let info: { version?: string } = {};

    function call<T>(method: string, args: unknown = {}, timeout = 60000): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            const id = ++sequence;
            const timer = window.setTimeout(() => {
                pendingCalls.delete(id);
                reject(new Error(`Android bridge timeout: ${method}`));
            }, timeout);
            pendingCalls.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
            try {
                bridge.invoke(id, method, JSON.stringify(args ?? {}));
            } catch (e) {
                window.clearTimeout(timer);
                pendingCalls.delete(id);
                reject(e instanceof Error ? e : new Error(String(e)));
            }
        });
    }

    (window as unknown as { __mcsimNativeResult?: (id: number, ok: boolean, json: string) => void }).__mcsimNativeResult = (
        id,
        ok,
        payloadJson,
    ) => {
        const entry = pendingCalls.get(id);
        if (!entry) return;
        pendingCalls.delete(id);
        window.clearTimeout(entry.timer);
        let payload: unknown = null;
        try {
            payload = payloadJson ? JSON.parse(payloadJson) : null;
        } catch {
            payload = null;
        }
        if (ok) entry.resolve(payload);
        else {
            const message = payload && typeof payload === 'object' && 'error' in payload
                ? String((payload as { error: unknown }).error)
                : 'Android bridge error';
            entry.reject(new Error(message));
        }
    };

    function emit(name: string, payload: unknown): void {
        if (name === 'openExternal') {
            const file = payload as FileResult;
            if (externalSubs.size === 0) {
                if (externalQueue.length < 10) externalQueue.push(file);
            } else {
                for (const cb of externalSubs) cb(file.path);
            }
            return;
        }
        if (name === 'back') {
            void handleBack();
            return;
        }
        const subs = listeners.get(name);
        if (subs) for (const cb of subs) cb(payload);
    }

    (window as unknown as { __mcsimNativeEvent?: (name: string, json: string) => void }).__mcsimNativeEvent = (name, json) => {
        let payload: unknown = {};
        try {
            payload = json ? JSON.parse(json) : {};
        } catch {
            payload = {};
        }
        emit(name, payload);
    };

    function on(name: string, cb: (payload: unknown) => void): () => void {
        let subs = listeners.get(name);
        if (!subs) {
            subs = new Set();
            listeners.set(name, subs);
        }
        subs.add(cb);
        return () => {
            subs?.delete(cb);
        };
    }

    async function handleBack(): Promise<void> {
        const event = new CustomEvent('mcsim:back', { cancelable: true });
        const consumed = !window.dispatchEvent(event);
        if (consumed) {
            await call('app.backResult', { handled: true }).catch(() => undefined);
            return;
        }
        if (dirty) {
            const discard = await api.confirmDiscard(dirtyName).catch(() => false);
            if (discard) await api.forceClose().catch(() => undefined);
            else await call('app.backResult', { handled: true }).catch(() => undefined);
            return;
        }
        await call('app.backResult', { handled: false }).catch(() => undefined);
    }

    function toFileResult(payload: unknown): FileResult | null {
        if (!payload || typeof payload !== 'object') return null;
        const raw = payload as { path?: string; content?: string; eol?: string };
        if (!raw.path) return null;
        const decoded = decodeText(raw.content ?? '');
        return {
            path: raw.path,
            content: decoded.text,
            eol: raw.eol === 'crlf' ? 'crlf' : decoded.eol,
        };
    }

    function mapSettings(raw: unknown): AiSettings {
        const s = (raw ?? {}) as Partial<AiSettings>;
        return {
            enabled: Boolean(s.enabled),
            baseUrl: s.baseUrl ?? '',
            model: s.model ?? '',
            includeScript: s.includeScript !== false,
            backend: 'api',
            acpCommand: '',
            acpArgs: '',
            acpCwd: '',
            hasKey: Boolean(s.hasKey),
            canEncrypt: s.canEncrypt !== false,
            acpEnvNames: [],
            acpEnvRev: 0,
        };
    }

    const api: DesktopApi = {
        /* ---------------- project folders / builds: not in the Android shell ---------------- */
        async previewStructure() {
            throw new Error(NOT_ON_ANDROID);
        },
        projectCommand: (async () => {
            throw new Error(NOT_ON_ANDROID);
        }) as unknown as DesktopApi['projectCommand'],
        async cancelBuild() {
            return false;
        },
        onBuildProgress() {
            return () => undefined;
        },
        async buildProject() {
            throw new Error(NO_PROJECT);
        },
        watchProject() {
            return () => undefined;
        },
        async chooseOutput() {
            return null;
        },
        async openProject() {
            return null;
        },
        async projectFiles() {
            throw new Error(NO_PROJECT);
        },
        async dependency() {
            throw new Error(NO_PROJECT);
        },

        /* ---------------- app / files ---------------- */
        async version() {
            if (info.version) return info.version;
            info = await call<{ version?: string }>('app.info');
            return info.version ?? '';
        },
        async openDoc() {
            /* The docs are desktop-only windows. */
        },
        async recentFiles() {
            return [];
        },
        async openExample() {
            /* examples/ is not packaged into the APK. */
        },
        async launchFile() {
            return null;
        },
        async openDialog() {
            return toFileResult(await call('file.open', { filters: ['mcsim', 'txt', 'mcchat'] }, 300000));
        },
        async readFile(path: string) {
            return toFileResult(await call('file.read', { path }));
        },
        async saveFile(path: string, content: string, eol: 'lf' | 'crlf') {
            const r = await call<{ path?: string } | null>('file.save', { path, content: encodeText(content, eol) });
            return r?.path ?? null;
        },
        async saveAsDialog(suggestedName: string, content: string, eol: 'lf' | 'crlf') {
            const r = await call<{ path?: string } | null>(
                'file.saveAs',
                { suggestedName, content: encodeText(content, eol), eol },
                300000,
            );
            return r?.path ?? null;
        },
        async exportText(suggestedName: string, content: string) {
            const r = await call<{ path?: string } | null>('file.exportText', { suggestedName, content }, 300000);
            return r?.path ?? null;
        },
        async importStructure() {
            const r = await call<{ name?: string; base64?: string } | null>('structure.import', {}, 300000);
            if (!r || !r.base64) return null;
            const name = r.name ?? 'structure.mcstructure';
            const bytes = base64ToBytes(r.base64);
            const magic = String.fromCharCode(bytes[0] ?? 0, bytes[1] ?? 0, bytes[2] ?? 0);
            if (magic === 'BD@' || magic === 'BDZ') {
                throw new Error('这个安卓版本不支持压缩的 BDX（需要 brotli 解压）；请先在电脑上转成 .mcstructure。');
            }
            return { name, kind: /\.bdx$/i.test(name) ? 'bdx' : 'mcstructure', base64: r.base64 };
        },
        async exportStructure(suggestedName: string, base64: string) {
            const r = await call<{ path?: string } | null>('structure.export', { suggestedName, base64 }, 300000);
            return r?.path ?? null;
        },
        async exportBdx() {
            throw new Error('这个安卓版本不支持导出压缩的 BDX；可以先导出 .mcstructure。');
        },
        async packGet(): Promise<PackStatus> {
            return { path: '', ok: false, error: '安卓版没有资源包文件夹' };
        },
        async packChoose(): Promise<PackStatus> {
            return { path: '', ok: false, error: '安卓版没有资源包文件夹' };
        },
        async packList() {
            return [];
        },
        async packRead() {
            return null;
        },

        /* ---------------- AI ---------------- */
        async aiChooseWorkingFolder() {
            return null;
        },
        async aiGetSettings() {
            return mapSettings(await call('ai.settings.get'));
        },
        async aiSetSettings(change) {
            if (change.backend === 'acp') return { error: '安卓版不支持 ACP 后端，请使用 OpenAI 兼容接口。' };
            const payload: Record<string, unknown> = {};
            for (const key of ['enabled', 'baseUrl', 'model', 'includeScript'] as const) {
                if (key in change) payload[key] = change[key];
            }
            if ('key' in change) payload.key = change.key;
            const r = await call<{ settings?: unknown; error?: string }>('ai.settings.set', payload);
            if (r.error) return { error: r.error };
            return { settings: mapSettings(r.settings) };
        },
        async aiChat(id: string, messages: AiMessage[], opts?: { test?: boolean }) {
            const r = await call<{ started?: boolean; error?: string }>('ai.chat', {
                id,
                messages,
                test: Boolean(opts?.test),
            });
            return r ?? {};
        },
        async aiCancel(id: string) {
            await call('ai.cancel', { id }).catch(() => undefined);
        },
        onAiEvent(cb: (event: AiEvent) => void) {
            return on('ai.event', (payload) => cb(payload as AiEvent));
        },
        async chatSaveAs(suggestedName: string, content: string) {
            const r = await call<{ path?: string } | null>('chat.saveAs', { suggestedName, content }, 300000);
            return r?.path ?? null;
        },
        async chatOpen() {
            const r = await call<{ path?: string; content?: string } | null>('chat.open', {}, 300000);
            return r?.path ? { path: r.path, content: r.content ?? '' } : null;
        },

        /* ---------------- ACP: needs a child process ---------------- */
        async acpStart() {
            return { error: '安卓版不支持 ACP 代理，请使用 OpenAI 兼容接口。' };
        },
        async acpSend() {
            return { error: '安卓版不支持 ACP 代理' };
        },
        async acpStop() {
            /* no ACP on Android */
        },
        onAcp() {
            return () => undefined;
        },

        /* ---------------- NetEase importer: needs the bundled CLI ---------------- */
        async importerStatus(): Promise<ImporterStatus> {
            return {
                run: null,
                cli: '',
                cliExists: false,
                canEncrypt: true,
                credentials: null,
                session: null,
                keyReady: false,
                deviceReady: false,
                linkKeyReady: false,
                enabled: false,
                consented: false,
                riskRemainingMs: 0,
            };
        },
        async importerSetEnabled() {
            return { enabled: false };
        },
        async importerAcceptConsent() {
            return { consented: false };
        },
        async importerClearRisk() {
            return { riskRemainingMs: 0 };
        },
        async importerImportLinkKey() {
            return { saved: false };
        },
        async importerSaveCredentials() {
            return { saved: false };
        },
        async importerClearCredentials() {
            return { saved: false };
        },
        async importerStart() {
            return { started: false };
        },
        async importerCancel() {
            /* no importer on Android */
        },
        async importerTerminalSend() {
            /* no importer on Android */
        },
        async importerLogin() {
            return { ok: false };
        },
        async importerForgetSession() {
            return { saved: false };
        },
        async importerPickFile() {
            return null;
        },
        async importerPreview() {
            throw new Error('安卓版不支持导入器');
        },
        async importerStageBdx() {
            throw new Error('安卓版不支持导入器');
        },
        async importerSendSms() {
            return { type: 'sms', ok: false, message: '安卓版不支持导入器' };
        },
        onImporterEvent() {
            return () => undefined;
        },

        /* ---------------- misc window glue ---------------- */
        async exportFolder(files) {
            const r = await call<{ path?: string } | null>('file.exportFolder', { files }, 300000);
            return r?.path ?? null;
        },
        async choose(message: string, buttons: string[]) {
            const r = await call<{ index?: number }>('app.choose', { message, buttons }, 300000);
            const index = r?.index ?? -1;
            return index >= 0 ? index : Math.max(0, buttons.length - 1);
        },
        async confirmDiscard(name: string) {
            const r = await call<{ ok?: boolean }>('app.confirmDiscard', { name }, 300000);
            return Boolean(r?.ok);
        },
        async setState(state: { dirty: boolean; name: string }) {
            dirty = state.dirty;
            dirtyName = state.name;
            await call('app.setState', state).catch(() => undefined);
        },
        async forceClose() {
            await call('app.forceClose').catch(() => undefined);
        },
        async setLanguage(lang: string) {
            await call('app.setLanguage', { lang }).catch(() => undefined);
        },
        onMenu() {
            return () => undefined;
        },
        onOpenRecent() {
            return () => undefined;
        },
        onOpenText() {
            return () => undefined;
        },
        onSaveAndClose() {
            return () => undefined;
        },
        onOpenExternal(cb: (path: string) => void) {
            externalSubs.add(cb);
            if (externalQueue.length) {
                const queued = externalQueue;
                externalQueue = [];
                window.setTimeout(() => {
                    for (const file of queued) cb(file.path);
                }, 0);
            }
            return () => {
                externalSubs.delete(cb);
            };
        },
    };

    // The bridge queues anything that arrives before this call, so this is the point where the
    // native side may start replaying a file that launched the app.
    void call('app.ready').catch(() => undefined);
    return api;
}

/* ------------------------------------------------------------------ install */

installPolyfills();

const existing = (window as unknown as { desktop?: DesktopApi }).desktop;
if (!existing && native) {
    (window as unknown as { desktop?: DesktopApi }).desktop = installNativeApi(native);
}
