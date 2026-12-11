/**
 * DOM-free engine facade for the native Android UI.
 *
 * The Compose shell cannot run the React app, but it does not have to re-implement the
 * simulator either: the whole engine (parser, commands, world, clock, export) is plain
 * TypeScript with no DOM dependency. This module wraps it into one object with JSON-in /
 * JSON-out methods, bundles it as an IIFE (`dist-engine/engine.js`) and runs it inside
 * QuickJS, inside the app process.
 *
 * Every public method returns a JSON *string* on purpose: crossing QuickJS <-> Kotlin with
 * strings keeps the bridge to a single `evaluate()` call per action, with no object graph to
 * marshal and nothing to keep alive on the Kotlin side.
 */
import { parse } from '../language/parser.ts';
import { diagnose } from '../diagnose.ts';
import { Simulation } from '../engine/simulation.ts';
import { snapshot, type WorldSnapshot } from '../engine/snapshot.ts';
import type { SimEvent } from '../engine/types.ts';
import { exportCommands, exportFunctionFiles, exportManifest } from '../export.ts';
import { runTests } from '../engine/testrun.ts';
import { formatEvent } from '../eventlog.ts';
import { bindPanelContext, panelAct, panelList, panelView } from './panels/index.ts';

/* ------------------------------------------------------------------ QuickJS polyfills */

/**
 * `structuredClone` is the one browser API the engine itself uses (every `setBlockData`
 * clones block data, structure export clones entity inventories). QuickJS has no DOM and no
 * structuredClone, so the bundle carries its own deep copy — same shape as the page's shim,
 * without the `window` dependency.
 */
function cloneDeep(value: unknown, seen: Map<object, unknown>): unknown {
    if (value === null || typeof value !== 'object') return value;
    if (value instanceof Date) return new Date(value.getTime());
    if (value instanceof RegExp) return new RegExp(value.source, value.flags);
    if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
        const view = value as unknown as { constructor: new (source: ArrayLike<number>) => ArrayBufferView };
        return new view.constructor(value as unknown as ArrayLike<number>);
    }
    const obj = value as object;
    const hit = seen.get(obj);
    if (hit) return hit;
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
    for (const key of Object.keys(value as Record<string, unknown>)) out[key] = cloneDeep((value as Record<string, unknown>)[key], seen);
    return out;
}

const g = globalThis as unknown as { structuredClone?: <T>(v: T) => T; performance?: { now(): number } };
if (typeof g.structuredClone !== 'function') {
    g.structuredClone = <T,>(value: T): T => cloneDeep(value, new Map()) as T;
}
/* QuickJS has no performance object; the engine only uses it for the profile's ms counters. */
if (typeof g.performance?.now !== 'function') {
    const origin = Date.now();
    g.performance = { now: () => Date.now() - origin };
}

/**
 * QuickJS 也没有 TextEncoder/TextDecoder，而 BDX 与 .mcstructure 的写出全走它。
 * 只实现 UTF-8 这一条路径，够用且不引依赖。
 */
const tg = globalThis as unknown as {
    TextEncoder?: new () => { encode(input?: string): Uint8Array };
    TextDecoder?: new (label?: string) => { decode(input?: ArrayBufferView): string };
};
if (typeof tg.TextEncoder !== 'function') {
    tg.TextEncoder = class {
        encode(input = ''): Uint8Array {
            const out: number[] = [];
            for (let i = 0; i < input.length; i++) {
                let c = input.charCodeAt(i);
                if (c >= 0xd800 && c <= 0xdbff && i + 1 < input.length) {
                    const d = input.charCodeAt(i + 1);
                    if (d >= 0xdc00 && d <= 0xdfff) {
                        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
                        i++;
                    }
                }
                if (c < 0x80) out.push(c);
                else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
                else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
                else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
            }
            return new Uint8Array(out);
        }
    };
}
if (typeof tg.TextDecoder !== 'function') {
    tg.TextDecoder = class {
        decode(input?: ArrayBufferView): string {
            if (!input) return '';
            const bytes = input instanceof Uint8Array ? input : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
            let out = '';
            for (let i = 0; i < bytes.length; ) {
                const b = bytes[i++];
                let c: number;
                if (b < 0x80) c = b;
                else if (b < 0xe0) c = ((b & 31) << 6) | (bytes[i++] & 63);
                else if (b < 0xf0) c = ((b & 15) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
                else c = ((b & 7) << 18) | ((bytes[i++] & 63) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
                if (c > 0xffff) {
                    c -= 0x10000;
                    out += String.fromCharCode(0xd800 + (c >> 10), 0xdc00 + (c & 1023));
                } else out += String.fromCharCode(c);
            }
            return out;
        }
    };
}

interface LoadResult {
    ok: boolean;
    /** 引擎的诊断没有 severity：解析错误、声明检查和指令检查混在一起，都是"编辑器会划线"的问题。 */
    diagnostics: { line: number; column?: number; message: string }[];
    chains: { name: string; line: number; blocks: number; position: number[] | null; facing: string }[];
    functions: string[];
    tests: string[];
    world: WorldSnapshot;
}

class Engine {
    private sim: Simulation | null = null;
    private text = '';
    private seenEvents = 0;

    load(text: string): string {
        this.text = text;
        this.seenEvents = 0;
        let result: ReturnType<typeof parse>;
        try {
            const d = diagnose(text);
            result = d.program;
            this.sim = new Simulation(result);
            bindPanelContext(this.sim, () => (this.sim ? new Simulation(this.sim.program) : null));
            const out: LoadResult = {
                ...this.describe(d.all, result),
                world: snapshot(this.sim),
            };
            return JSON.stringify(out);
        } catch (e) {
            this.sim = null;
            return JSON.stringify({
                ok: false,
                diagnostics: [{ line: 1, message: e instanceof Error ? e.message : String(e) }],
                chains: [],
                functions: [],
                tests: [],
                world: null,
            });
        }
    }

    /** 只做语法/声明/指令检查，不碰正在跑的仿真。编辑器输入停顿后调的就是它。 */
    check(text: string): string {
        try {
            const d = diagnose(text);
            return JSON.stringify({ ...this.describe(d.all, d.program), world: null });
        } catch (e) {
            return JSON.stringify({
                ok: false,
                diagnostics: [{ line: 1, message: e instanceof Error ? e.message : String(e) }],
                chains: [],
                functions: [],
                tests: [],
                world: null,
            });
        }
    }

    private describe(
        all: { line: number; column?: number; message: string }[],
        program: ReturnType<typeof parse>,
    ): Omit<LoadResult, 'world'> {
        return {
            ok: all.length === 0,
            diagnostics: all.slice(0, 200).map((x) => ({
                line: x.line,
                ...(x.column ? { column: x.column } : {}),
                message: x.message,
            })),
            chains: program.chains.map((c) => ({
                name: c.name,
                line: c.line,
                blocks: c.nodes.length,
                position: c.positioned ? c.position : null,
                facing: c.facing,
            })),
            functions: program.functions.map((f) => f.name),
            tests: program.tests.map((t) => t.name),
        };
    }

    /** 每次动作后一起交出去的增量事件：只发上次之后新产生的，避免整段日志重复传输。 */
    private drain(): SimEvent[] {
        if (!this.sim) return [];
        const all = this.sim.events;
        const out = all.slice(this.seenEvents);
        this.seenEvents = all.length;
        return out;
    }

    private eventsJson(events: SimEvent[]): unknown[] {
        return events.slice(-300).map((e) => {
            try {
                return { text: formatEvent(e), tick: e.tick, line: e.line, kind: e.type };
            } catch {
                return { text: `${e.type} @ tick ${e.tick}`, tick: e.tick, line: e.line, kind: e.type };
            }
        });
    }

    /**
     * `withWorld = false` 只回 tick + 事件：播放时每刻都重新快照整个世界太贵（方块上千），
     * UI 会退到每几刻拉一次 `world`。
     */
    private state(extra: Record<string, unknown> = {}, withWorld = true): string {
        if (!this.sim) return JSON.stringify({ error: 'no script loaded' });
        const body: Record<string, unknown> = {
            ...extra,
            tick: this.sim.tick,
            events: this.eventsJson(this.drain()),
        };
        if (withWorld) body.world = snapshot(this.sim);
        return JSON.stringify(body);
    }

    advance(ticks: number, withWorld = true): string {
        if (!this.sim) return JSON.stringify({ error: 'no script loaded' });
        const wanted = Math.max(0, Math.min(10000, Math.floor(ticks) || 0));
        this.sim.advance(wanted);
        return this.state({}, withWorld);
    }

    step(): string {
        if (!this.sim) return JSON.stringify({ error: 'no script loaded' });
        const info = this.sim.step();
        return this.state({ step: info });
    }

    reset(): string {
        if (!this.sim) return JSON.stringify({ error: 'no script loaded' });
        this.sim.reset();
        this.seenEvents = 0;
        bindPanelContext(this.sim, () => (this.sim ? new Simulation(this.sim.program) : null));
        return this.state();
    }

    /** 面板清单：Kotlin 侧的下拉菜单直接读这个。 */
    panels(): string {
        return JSON.stringify({ panels: panelList() });
    }

    /**
     * 插件面板：`view` 只描述，`act` 执行一个按钮/拖拽。面板的业务逻辑全在这里，
     * Kotlin 拿到的是要画的 block 列表和可选的插入文本/保存文件请求。
     */
    panel(id: string, action: string, form: Record<string, unknown>, data: unknown): string {
        const flat: Record<string, string> = {};
        for (const [k, v] of Object.entries(form ?? {})) {
            if (v === null || v === undefined) continue;
            flat[k] = typeof v === 'string' ? v : String(v);
        }
        const host = (data ?? undefined) as Record<string, unknown> | undefined;
        try {
            const reply = action ? panelAct(id, action, flat, host) : panelView(id, flat, host);
            return JSON.stringify(reply);
        } catch (e) {
            return JSON.stringify({
                view: { id, title: id, blocks: [{ kind: 'note', tone: 'bad', text: e instanceof Error ? e.message : String(e) }] },
            });
        }
    }

    activate(chain: string | null): string {
        if (!this.sim) return JSON.stringify({ error: 'no script loaded' });
        const names = chain ? [chain] : this.sim.program.chains.map((c) => c.name);
        for (const n of names) this.sim.activate(n);
        return this.state({ activated: names });
    }

    deactivate(chain: string | null): string {
        if (!this.sim) return JSON.stringify({ error: 'no script loaded' });
        const names = chain ? [chain] : this.sim.program.chains.map((c) => c.name);
        for (const n of names) this.sim.deactivate(n);
        return this.state({ deactivated: names });
    }

    /** 运行一次：不改动力状态，只让这条链的方块各跑一遍。 */
    runOnce(chain: string | null): string {
        if (!this.sim) return JSON.stringify({ error: 'no script loaded' });
        const names = chain ? [chain] : this.sim.program.chains.map((c) => c.name);
        const results: { chain: string; nodes: { line: number; success: boolean; skipped: boolean }[] }[] = [];
        for (const n of names) results.push({ chain: n, nodes: this.sim.runChain(n) });
        return this.state({ ran: results });
    }

    /** 控制台里敲的一条命令，执行者默认是「服务器」，位置取世界原点。 */
    command(text: string): string {
        if (!this.sim) return JSON.stringify({ error: 'no script loaded' });
        let ok = false;
        let message = '';
        try {
            ok = this.sim.runCommand(text, null, [0, 64, 0]);
        } catch (e) {
            message = e instanceof Error ? e.message : String(e);
        }
        return this.state({ ok, message });
    }

    chat(text: string): string {
        if (!this.sim) return JSON.stringify({ error: 'no script loaded' });
        this.sim.sendChat(text, null);
        return this.state();
    }

    world(): string {
        if (!this.sim) return JSON.stringify({ error: 'no script loaded' });
        return JSON.stringify(snapshot(this.sim));
    }

    profile(): string {
        if (!this.sim) return JSON.stringify({ error: 'no script loaded' });
        const lines = [...this.sim.profile.lines.entries()].map(([line, s]) => ({ line, ...s }));
        return JSON.stringify({ lines, ticks: this.sim.profile.ticks.slice(-120) });
    }

    /** 导出：commands = 每条链的指令文本，manifest = 结构清单，functions = .mcfunction 文件。 */
    export(kind: string, chain: string | null): string {
        if (!this.sim) return JSON.stringify({ error: 'no script loaded' });
        const program = this.sim.program;
        const chains = chain ? program.chains.filter((c) => c.name === chain) : program.chains;
        if (kind === 'functions') {
            return JSON.stringify({ files: exportFunctionFiles(program) });
        }
        const files = chains.map((c) => ({
            name: `${c.name || 'chain'}.${kind === 'manifest' ? 'txt' : 'txt'}`,
            content: kind === 'manifest' ? exportManifest(c) : exportCommands(c),
        }));
        return JSON.stringify({ files });
    }

    tests(): string {
        if (!this.sim) return JSON.stringify({ error: 'no script loaded' });
        const results = runTests(parse(this.text));
        return JSON.stringify({ results });
    }

    /** 编辑器里的行 → 该行属于哪条链的哪个方块，供 UI 高亮和跳转。 */
    outline(): string {
        if (!this.sim) return JSON.stringify({ error: 'no script loaded' });
        const program = this.sim.program;
        return JSON.stringify({
            chains: program.chains.map((c) => ({
                name: c.name,
                line: c.line,
                blocks: c.nodes.map((n) => ({ line: n.line, command: n.command })),
            })),
        });
    }
}

const engine = new Engine();

/**
 * QuickJS entry point. Kotlin calls
 *   MCSimHandle('<method>', '<json-encoded args>')
 * and gets a JSON string back; nothing else is bound across the bridge.
 */
(globalThis as unknown as { MCSimHandle: (method: string, argsJson: string) => string }).MCSimHandle = (
    method: string,
    argsJson: string,
): string => {
    let args: unknown = {};
    try {
        args = argsJson ? JSON.parse(argsJson) : {};
    } catch {
        args = {};
    }
    const a = (args ?? {}) as Record<string, unknown>;
    const str = (k: string): string => (typeof a[k] === 'string' ? (a[k] as string) : '');
    const num = (k: string): number => (typeof a[k] === 'number' ? (a[k] as number) : 0);
    const chain = typeof a.chain === 'string' && a.chain ? (a.chain as string) : null;
    try {
        switch (method) {
            case 'load':
                return engine.load(str('text'));
            case 'check':
                return engine.check(str('text'));
            case 'advance':
                return engine.advance(num('ticks'), a.world !== false);
            case 'step':
                return engine.step();
            case 'reset':
                return engine.reset();
            case 'activate':
                return engine.activate(chain);
            case 'deactivate':
                return engine.deactivate(chain);
            case 'runOnce':
                return engine.runOnce(chain);
            case 'command':
                return engine.command(str('text'));
            case 'chat':
                return engine.chat(str('text'));
            case 'world':
                return engine.world();
            case 'profile':
                return engine.profile();
            case 'export':
                return engine.export(str('kind'), chain);
            case 'tests':
                return engine.tests();
            case 'outline':
                return engine.outline();
            case 'panels':
                return engine.panels();
            case 'panel':
                return engine.panel(str('id'), str('action'), (a.form ?? {}) as Record<string, unknown>, a.data);
            default:
                return JSON.stringify({ error: `unknown method ${method}` });
        }
    } catch (e) {
        return JSON.stringify({ error: e instanceof Error ? `${e.message}` : String(e) });
    }
};
