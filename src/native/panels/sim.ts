import type { Simulation } from '../../engine/simulation.ts';
import { runTests, type TestResult } from '../../engine/testrun.ts';
import { holderName } from '../../engine/scoreboard.ts';
import type { Panel, Reply, Form } from './types.ts';
import { flag } from './types.ts';

/* ------------------------------------------------------------------ 测试 */

let results: Record<string, TestResult> = {};
let resultsFor = '';

export const testsPanel: Panel = {
    id: 'tests',
    title: '测试',
    view(form: Form): Reply {
        const sim = simRef;
        if (!sim) return { view: { id: 'tests', title: '测试', blocks: [{ kind: 'note', tone: 'bad', text: '还没有加载脚本' }] } };
        const tests = sim.program.tests;
        const names = tests.map((t) => t.name);
        const checked = names.filter((n) => flag(form, `chk.${n}`, true));
        const blocks: Reply['view']['blocks'] = [];
        if (!names.length) {
            blocks.push(
                { kind: 'note', tone: 'muted', text: '这个脚本还没有 test 块。' },
                {
                    kind: 'text',
                    title: '可以这样写',
                    value: `test 计数：
    run main
    expect score alice n == 1
    expect tag @a has ready
    expect block 0 64 0 gold_block
    expect particles >= 64`,
                    mono: true,
                },
            );
            return { view: { id: 'tests', title: '测试', blocks } };
        }
        const shown = names.flatMap((n) => (results[n] ? [results[n]] : []));
        const passed = shown.filter((r) => r.passed).length;
        blocks.push({
            kind: 'actions',
            items: [
                { key: 'runAll', label: '全部运行', primary: true },
                { key: 'runChecked', label: `运行勾选（${checked.length}/${names.length}）`, enabled: checked.length > 0 },
                { key: 'all', label: '全选' },
                { key: 'invert', label: '反选' },
            ],
        });
        if (shown.length) {
            blocks.push({
                kind: 'note',
                tone: passed === shown.length ? 'ok' : 'bad',
                text: `通过 ${passed} / ${shown.length}`,
            });
        }
        blocks.push({
            kind: 'list',
            items: tests.map((t) => {
                const r = results[t.name];
                return {
                    key: t.name,
                    title: t.name,
                    subtitle: r ? `${r.checks} 项检查` : '未运行',
                    mark: r ? (r.passed ? 'ok' : 'bad') : 'idle',
                    lines: r?.failures.map((f) => `第 ${f.line} 行：${f.message}`),
                    action: `run:${t.name}`,
                };
            }),
        });
        blocks.push({ kind: 'note', tone: 'muted', text: '点一行只跑这一个；点“全部运行”跑所有。' });
        return { view: { id: 'tests', title: '测试', blocks } };
    },
};

export function runTestAction(form: Form, action: string): string | null {
    const sim = simRef;
    if (!sim) return null;
    const names = sim.program.tests.map((t) => t.name);
    const checked = names.filter((n) => flag(form, `chk.${n}`, true));
    const only = (list: string[]) => new Set(list);
    const base = sim;
    const make = () => (newSimRef ? newSimRef() : null) ?? base;
    if (action === 'runAll') results = merge(runTests(base.program, make, only(names)));
    else if (action === 'runChecked') results = merge(runTests(base.program, make, only(checked)));
    else if (action.startsWith('run:')) {
        const one = action.slice(4);
        results = merge(runTests(base.program, make, only([one])));
        return `已运行 ${one}`;
    } else if (action === 'all') return 'all';
    else if (action === 'invert') return 'invert';
    else return null;
    const list = Object.values(results);
    return `通过 ${list.filter((r) => r.passed).length} / ${list.length}`;
}

function merge(list: TestResult[]): Record<string, TestResult> {
    const next = { ...results };
    for (const r of list) next[r.name] = r;
    return next;
}

export function resetTestResults(): void {
    results = {};
    resultsFor = '';
}

/* ------------------------------------------------------------------ 性能 */

export const profilePanel: Panel = {
    id: 'profile',
    title: '性能',
    view(): Reply {
        const sim = simRef;
        if (!sim) return { view: { id: 'profile', title: '性能', blocks: [{ kind: 'note', tone: 'bad', text: '还没有加载脚本' }] } };
        const commandOf = new Map<number, string>();
        for (const c of sim.program.chains) for (const n of c.nodes) if (n.command) commandOf.set(n.line, `/${n.command}`);
        const rows = [...sim.profile.lines.entries()].map(([line, s]) => ({ line, ...s })).sort((a, b) => b.ms - a.ms || b.runs - a.runs);
        const total = rows.reduce((x, r) => x + r.ms, 0) || 1;
        const ticks = sim.profile.ticks;
        const max = ticks.reduce((m, x) => Math.max(m, x.jobs), 0);
        const cap = Number(sim.world.gamerules.maxcommandchainlength);
        const fmt = (n: number) => (n >= 100 ? n.toFixed(0) : n >= 1 ? n.toFixed(2) : n.toFixed(3));
        const blocks: Reply['view']['blocks'] = [
            { kind: 'actions', items: [{ key: 'resetProfile', label: '清零' }] },
        ];
        if (ticks.length) {
            blocks.push({
                kind: 'note',
                tone: max > cap * 0.8 ? 'warn' : 'ok',
                text: `${ticks.length} 刻有统计 · 单刻最多 ${max} 条命令（链长上限 ${cap}）`,
            });
        }
        if (!rows.length) {
            blocks.push({ kind: 'note', tone: 'warn', text: '还没有统计。跑几刻之后再看。' });
        } else {
            blocks.push({
                kind: 'table',
                head: ['行', '命令', '次数', '失败', '分支', 'ms', '均', '占比'],
                rows: rows.slice(0, 80).map((r) => [
                    String(r.line),
                    (commandOf.get(r.line) ?? '-').slice(0, 48),
                    String(r.runs),
                    String(r.fail || ''),
                    String(r.leaves || ''),
                    fmt(r.ms),
                    fmt(r.ms / r.runs),
                    `${Math.round((r.ms / total) * 100)}%`,
                ]),
                widths: [36, 0, 42, 38, 38, 48, 44, 42],
                tap: 'jump',
            });
        }
        blocks.push({ kind: 'note', tone: 'muted', text: '点一行跳到脚本里对应的位置。' });
        return { view: { id: 'profile', title: '性能', blocks } };
    },
};

/* ------------------------------------------------------------------ 记分板 */

export const scoreboardPanel: Panel = {
    id: 'scoreboard',
    title: '记分板',
    view(): Reply {
        const sim = simRef;
        if (!sim) return { view: { id: 'scoreboard', title: '记分板', blocks: [{ kind: 'note', tone: 'bad', text: '还没有加载脚本' }] } };
        const w = sim.world;
        const names = [...w.scores.keys()];
        const blocks: Reply['view']['blocks'] = [];
        if (!names.length) {
            blocks.push({ kind: 'note', tone: 'muted', text: '还没有记分板。' });
            return { view: { id: 'scoreboard', title: '记分板', blocks } };
        }
        const rows = (name: string, order: 'ascending' | 'descending') =>
            [...(w.scores.get(name) ?? [])]
                .sort((a, b) => (order === 'ascending' ? a[1] - b[1] : b[1] - a[1]))
                .map(([key, v]) => [holderName(w, key), String(v)]);
        const shown = ['sidebar', 'list', 'belowname'].flatMap((slot) => {
            const d = w.scoreDisplay[slot];
            return d ? [{ slot, ...d }] : [];
        });
        for (const d of shown) {
            blocks.push({
                kind: 'text',
                title: `${d.slot} · ${w.objectiveNames.get(d.objective) ?? d.objective}`,
                value: rows(d.objective, d.order === 'ascending' ? 'ascending' : 'descending').map(([a, b]) => `${a}  ${b}`).join('\n') || '（空）',
                mono: true,
            });
        }
        for (const n of names.filter((x) => !shown.some((d) => d.objective === x))) {
            blocks.push({
                kind: 'text',
                title: `${w.objectiveNames.get(n) ?? n}（未显示）`,
                value: rows(n, 'descending').map(([a, b]) => `${a}  ${b}`).join('\n') || '（空）',
                mono: true,
            });
        }
        return { view: { id: 'scoreboard', title: '记分板', blocks } };
    },
};

/* ------------------------------------------------------------------ 共享引用 */

/**
 * 面板描述函数由 NativeEngine 注入这两个引用：面板只读当前仿真，测试另建一份干净的仿真
 * （和页面上的 newSim() 一致），这样跑测试不会改动用户正在看的世界。
 */
export let simRef: Simulation | null = null;
export let newSimRef: (() => Simulation | null) | null = null;

export function bindSim(sim: Simulation | null, make: (() => Simulation | null) | null): void {
    if (sim !== simRef) {
        simRef = sim;
        if (resultsFor !== `${sim?.program.chains.length}:${sim?.tick}`) resetTestResults();
    }
    newSimRef = make;
}
