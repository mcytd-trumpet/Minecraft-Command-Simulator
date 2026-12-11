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
        return this.state();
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
                blocks: c.nodes.map((n) => ({ line: n.line, command: n.command, mode: n.mode })),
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
            default:
                return JSON.stringify({ error: `unknown method ${method}` });
        }
    } catch (e) {
        return JSON.stringify({ error: e instanceof Error ? `${e.message}` : String(e) });
    }
};
