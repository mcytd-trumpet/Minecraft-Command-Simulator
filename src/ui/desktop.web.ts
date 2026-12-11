/**
 * Android / browser shim for `window.desktop`.
 *
 * The desktop build gets its `DesktopApi` from the Electron preload. Inside the Android
 * shell there is no preload, only `window.MCSimNative` (see docs/android/architecture.md),
 * so this module installs an implementation backed by that bridge. It is imported first in
 * `main.tsx`; `desktop.ts` snapshots `window.desktop` when it is evaluated, so the shim has
 * to be in place before any other UI module runs.
 *
 * When neither the Android bridge nor Electron is present (opening the built page in a
 * plain browser) a small download/upload implementation is installed instead, which is
 * enough to look at the UI and run scripts.
 */
import ResizeObserverPolyfill from 'resize-observer-polyfill';
import type { AiEvent, AiMessage, AiSettings, DesktopApi, FileResult, PackStatus } from './desktop.ts';

/* ------------------------------------------------------------------ old WebView polyfills */

function installPolyfills(): void {
    const w = window as unknown as Record<string, unknown>;
    if (typeof w.ResizeObserver === 'undefined') w.ResizeObserver = ResizeObserverPolyfill;

    if (typeof w.queueMicrotask !== 'undefined') {
        /* present since Chrome 71 */
    } else {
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

    // Element.scrollTo 是 Chrome 61 才有的；日志面板与导入面板挂载后立刻调用，缺了它整页
    // 会被 ErrorBoundary 换成「出错了」。
    type Scrollable = { scrollTop?: number; scrollLeft?: number; scrollTo?: unknown; scrollBy?: unknown };
    const scrollable: Scrollable[] = [];
    if (typeof Element !== 'undefined') scrollable.push(Element.prototype as unknown as Scrollable);
    if (typeof Window !== 'undefined') scrollable.push(Window.prototype as unknown as Scrollable);
    for (const proto of scrollable) {
        if (!proto.scrollTo) {
            proto.scrollTo = function (this: Scrollable, x: unknown, y?: unknown) {
                const arg = x as { top?: number; left?: number };
                const top = arg && typeof arg === 'object' ? Number(arg.top) || 0 : Number(y) || 0;
                const left = arg && typeof arg === 'object' ? Number(arg.left) || 0 : Number(x) || 0;
                this.scrollTop = top;
                this.scrollLeft = left;
            };
        }
        if (!proto.scrollBy) {
            proto.scrollBy = function (this: Scrollable, x: unknown, y?: unknown) {
                const arg = x as { top?: number; left?: number };
                const dx = arg && typeof arg === 'object' ? Number(arg.left) || 0 : Number(x) || 0;
                const dy = arg && typeof arg === 'object' ? Number(arg.top) || 0 : Number(y) || 0;
                this.scrollLeft = (this.scrollLeft ?? 0) + dx;
                this.scrollTop = (this.scrollTop ?? 0) + dy;
            };
        }
    }

    if (typeof w.structuredClone === 'undefined') {
        w.structuredClone = <T,>(value: T): T => cloneDeep(value, new Map()) as T;
    }
}

/** structuredClone for WebViews older than Chrome 98 (Android 7/8/9 system WebView). */
function cloneDeep(value: unknown, seen: Map<object, unknown>): unknown {
    if (value === null || typeof value !== 'object') return value;
    if (value instanceof Date) return new Date(value.getTime());
    if (value instanceof RegExp) return new RegExp(value.source, value.flags);
    if (value instanceof ArrayBuffer) return value.slice(0);
    if (value instanceof DataView) {
        const buffer = value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
        return new DataView(buffer);
    }
    if (ArrayBuffer.isView(value)) {
        const view = value as unknown as { constructor: new (source: ArrayLike<number>) => ArrayBufferView };
        return new view.constructor(value as unknown as ArrayLike<number>);
    }
    const obj = value as object;
    if (seen.has(obj)) return seen.get(obj);

    if (Array.isArray(value)) {
        const out: unknown[] = [];
        seen.set(obj, out);
        for (const item of value) out.push(cloneDeep(item, seen));
        return out;
    }
    if (value instanceof Map) {
        const out = new Map();
        seen.set(obj, out);
        value.forEach((v, k) => out.set(cloneDeep(k, seen), cloneDeep(v, seen)));
        return out;
    }
    if (value instanceof Set) {
        const out = new Set();
        seen.set(obj, out);
        value.forEach((v) => out.add(cloneDeep(v, seen)));
        return out;
    }
    const out: Record<string, unknown> = {};
    seen.set(obj, out);
    for (const key of Object.keys(value as Record<string, unknown>)) {
        out[key] = cloneDeep((value as Record<string, unknown>)[key], seen);
    }
    return out;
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

    function mapPack(raw: unknown): PackStatus {
        const p = (raw ?? {}) as { path?: string; ok?: boolean; name?: string; version?: string; minEngine?: string; error?: string };
        const path = p.path ?? '';
        if (p.ok) return { path, ok: true, name: p.name ?? '', version: p.version ?? '', minEngine: p.minEngine ?? '' };
        return { path, ok: false, error: p.error ?? '资源包不可用' };
    }

    const api: DesktopApi = {
        async version() {
            if (info.version) return info.version;
            info = await call<{ version?: string }>('app.info');
            return info.version ?? '';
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
                throw new Error('这个安卓版本不支持 BDX（需要 brotli 解压）；请先在电脑上转成 .mcstructure。');
            }
            return { name, kind: 'mcstructure', base64: r.base64 };
        },
        async exportStructure(suggestedName: string, base64: string) {
            const r = await call<{ path?: string } | null>('structure.export', { suggestedName, base64 }, 300000);
            return r?.path ?? null;
        },
        async exportBdx() {
            throw new Error('这个安卓版本不支持导出 BDX；可以先导出 .mcstructure。');
        },
        async packGet() {
            return mapPack(await call('pack.get'));
        },
        async packChoose() {
            return mapPack(await call('pack.choose', {}, 300000));
        },
        async packList(dir: string) {
            const r = await call<{ files?: string[] }>('pack.list', { dir });
            return r?.files ?? [];
        },
        async packRead(rel: string, kind?: 'text' | 'base64') {
            const r = await call<{ data?: string } | null>('pack.read', { rel, kind: kind ?? 'text' });
            return r?.data ?? null;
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
        async acpStart() {
            return { error: '安卓版不支持 ACP 代理' };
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
        async importerStatus() {
            return {
                cli: '',
                cliExists: false,
                canEncrypt: true,
                credentials: null,
                session: null,
                keyReady: false,
                deviceReady: false,
                linkKeyReady: false,
                unsupported: 'android',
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
        async importerLogin() {
            return { ok: false };
        },
        async importerForgetSession() {
            return { saved: false };
        },
        async importerPickFile() {
            return null;
        },
        async importerSendSms() {
            return { type: 'sms', ok: false, message: '安卓版不支持导入器' };
        },
        onImporterEvent() {
            return () => undefined;
        },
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

/* ------------------------------------------------------------------ browser fallback */

function installBrowserApi(): DesktopApi {
    const download = (name: string, content: string): string => {
        const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        a.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        return name;
    };

    const pick = (accept: string): Promise<File | null> =>
        new Promise((resolve) => {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = accept;
            input.style.display = 'none';
            let settled = false;
            const done = (file: File | null) => {
                if (settled) return;
                settled = true;
                input.remove();
                resolve(file);
            };
            input.addEventListener('change', () => done(input.files?.[0] ?? null));
            window.addEventListener('focus', () => window.setTimeout(() => done(input.files?.[0] ?? null), 800), { once: true });
            document.body.appendChild(input);
            input.click();
        });

    const read = async (file: File): Promise<FileResult> => {
        const decoded = decodeText(await file.text());
        return { path: file.name, content: decoded.text, eol: decoded.eol };
    };

    const noPack = (): PackStatus => ({ path: '', ok: false, error: '浏览器里没有资源包文件夹' }) as PackStatus;

    const api: DesktopApi = {
        async version() {
            return '0.7.0-web';
        },
        async launchFile() {
            const file = await pick('.mcsim,.txt,.mcchat');
            return file ? read(file) : null;
        },
        async openDialog() {
            const file = await pick('.mcsim,.txt,.mcchat');
            return file ? read(file) : null;
        },
        async readFile() {
            return null;
        },
        async saveFile(path, content) {
            return download(path.split(/[\\/]/).pop() ?? 'untitled.mcsim', content);
        },
        async saveAsDialog(name, content) {
            return download(name, content);
        },
        async exportText(name, content) {
            return download(name, content);
        },
        async importStructure() {
            const file = await pick('.mcstructure,.bdx');
            if (!file) return null;
            const bytes = new Uint8Array(await file.arrayBuffer());
            let binary = '';
            for (let i = 0; i < bytes.length; i += 0x8000) {
                binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
            }
            return { name: file.name, kind: file.name.endsWith('.bdx') ? 'bdx' : 'mcstructure', base64: btoa(binary) };
        },
        async exportStructure(name) {
            window.alert(`浏览器里不能直接保存 ${name}，请使用安卓或桌面版。`);
            return null;
        },
        async exportBdx() {
            throw new Error('浏览器里不支持导出 BDX');
        },
        async packGet() {
            return noPack();
        },
        async packChoose() {
            return noPack();
        },
        async packList() {
            return [];
        },
        async packRead() {
            return null;
        },
        async aiGetSettings() {
            return {
                enabled: false,
                baseUrl: 'https://api.openai.com/v1',
                model: '',
                includeScript: true,
                backend: 'api',
                acpCommand: '',
                acpArgs: '',
                acpCwd: '',
                hasKey: false,
                canEncrypt: false,
                acpEnvNames: [],
                acpEnvRev: 0,
            };
        },
        async aiSetSettings() {
            return { error: '浏览器里不支持 AI，请使用安卓或桌面版。' };
        },
        async aiChat() {
            return { error: '浏览器里不支持 AI，请使用安卓或桌面版。' };
        },
        async aiCancel() {
            /* nothing to cancel */
        },
        onAiEvent() {
            return () => undefined;
        },
        async chatSaveAs(name, content) {
            return download(name, content);
        },
        async chatOpen() {
            const file = await pick('.mcchat');
            if (!file) return null;
            return { path: file.name, content: await file.text() };
        },
        async acpStart() {
            return { error: '浏览器里不支持 ACP' };
        },
        async acpSend() {
            return { error: '浏览器里不支持 ACP' };
        },
        async acpStop() {
            /* no ACP */
        },
        onAcp() {
            return () => undefined;
        },
        async importerStatus() {
            return {
                cli: '',
                cliExists: false,
                canEncrypt: false,
                unsupported: 'browser',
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
            /* no importer */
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
        async importerSendSms() {
            return { type: 'sms', ok: false, message: '浏览器里不支持导入器' };
        },
        onImporterEvent() {
            return () => undefined;
        },
        async exportFolder(files) {
            for (const file of files) download(file.path.split('/').pop() ?? 'file.txt', file.content);
            return files.length ? 'downloads' : null;
        },
        async choose(message, buttons) {
            if (buttons.length <= 2) return window.confirm(message) ? 0 : buttons.length - 1;
            const answer = window.prompt(`${message}\n${buttons.map((b, i) => `${i + 1}. ${b}`).join('\n')}`, '1');
            const n = Number(answer) - 1;
            return Number.isInteger(n) && n >= 0 && n < buttons.length ? n : buttons.length - 1;
        },
        async confirmDiscard() {
            return window.confirm('未保存的修改会丢失，继续吗？');
        },
        async setState() {
            /* nothing to persist */
        },
        async forceClose() {
            window.close();
        },
        async setLanguage(lang) {
            try {
                localStorage.setItem('mcsim:lang', lang);
            } catch {
                /* optional */
            }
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
        onOpenExternal() {
            return () => undefined;
        },
    };
    return api;
}

/* ------------------------------------------------------------------ install */

installPolyfills();

const existing = (window as unknown as { desktop?: DesktopApi }).desktop;
if (!existing) {
    (window as unknown as { desktop?: DesktopApi }).desktop = native ? installNativeApi(native) : installBrowserApi();
}
