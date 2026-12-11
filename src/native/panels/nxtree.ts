import { DEFAULT_SPEC, generate, verify, type NxSpec } from '../../plugins/nxtree/core.ts';
import type { Vec3 } from '../../language/types.ts';
import { wrapCommand } from '../../language/format.ts';
import { f, flag, hex, num, triple, tripleFields, type Form, type Panel, type Reply } from './types.ts';

/** 和页面上的 LIVE_LIMIT 一致：超过这个点数只生成、不验证（验证要真跑一遍命令）。 */
const LIVE_LIMIT = 32768;
/** QuickJS 里跑 3 万个粒子太慢，超过就退到「只生成」。 */
const VERIFY_LIMIT = 8192;
const PREVIEW = 4096;

const specOf = (form: Form): NxSpec | null => {
    const counts = triple(form, 'counts', DEFAULT_SPEC.counts);
    const spacing = triple(form, 'spacing', DEFAULT_SPEC.spacing);
    const center = triple(form, 'center', DEFAULT_SPEC.center);
    const helper = triple(form, 'helper', DEFAULT_SPEC.helperPos);
    if (!counts || !spacing || !center || !helper) return null;
    return {
        counts,
        spacing,
        center,
        helperPos: helper,
        yawTag: form.yaw ?? DEFAULT_SPEC.yawTag,
        pitchTag: form.pitch ?? DEFAULT_SPEC.pitchTag,
        action: form.action ?? DEFAULT_SPEC.action,
    };
};

let cacheKey = '';
let cache: { command: string; entities: string; levels: { axis: string; step: number }[]; points: Vec3[]; status: string[]; tone: 'ok' | 'warn' | 'bad' | 'muted'; bounds: string; ok: boolean } | null = null;

function compute(form: Form) {
    const spec = specOf(form);
    const key = JSON.stringify([spec, flag(form, 'split', true)]);
    if (cache && key === cacheKey) return cache;
    cacheKey = key;
    if (!spec) {
        cache = { command: '', entities: '', levels: [], points: [], status: ['每个坐标格都要填数字'], tone: 'bad', bounds: '', ok: false };
        return cache;
    }
    const total = spec.counts[0] * spec.counts[1] * spec.counts[2];
    try {
        if (total > VERIFY_LIMIT) {
            const g = generate(spec);
            cache = {
                command: g.command,
                entities: g.entities,
                levels: g.levels,
                points: [],
                status: total > LIVE_LIMIT
                    ? [`${total} 个点，超过 ${LIVE_LIMIT} 只生成不验证`]
                    : [`${total} 个点，超过 ${VERIFY_LIMIT} 未验证（验证要真跑一遍）`],
                tone: 'warn',
                bounds: '',
                ok: false,
            };
            return cache;
        }
        const v = verify(spec);
        const a = v.analysis;
        const ok = a.problems.length === 0 && a.matchesGrid;
        const sampled = a.points.length > PREVIEW ? a.points.filter((_, i) => i % Math.ceil(a.points.length / PREVIEW) === 0) : a.points;
        cache = {
            command: v.generated.command,
            entities: v.generated.entities,
            levels: v.generated.levels,
            points: sampled,
            status: a.problems.length ? a.problems.slice(0, 6) : [`${a.branches} 个分支，${a.unique} 个不重复落点`],
            tone: a.problems.length ? 'bad' : 'ok',
            bounds: a.min && a.max ? `${a.min.join(', ')} .. ${a.max.join(', ')}` : '',
            ok,
        };
    } catch (e) {
        cache = { command: '', entities: '', levels: [], points: [], status: [(e as Error).message], tone: 'bad', bounds: '', ok: false };
    }
    return cache;
}

/** 散点：把点云按两个轴裁到 0..1，2% 边距。 */
function scatter(points: Vec3[], a: number, b: number) {
    if (!points.length) return [];
    const at = (i: number) => points.map((p) => p[i]);
    const lo = (v: number[]) => Math.min(...v);
    const hi = (v: number[]) => Math.max(...v);
    const [x0, x1] = [lo(at(a)), hi(at(a))];
    const [y0, y1] = [lo(at(b)), hi(at(b))];
    const sx = x1 - x0 || 1;
    const sy = y1 - y0 || 1;
    return points.map((p) => [0.04 + ((p[a] - x0) / sx) * 0.92, 0.96 - ((p[b] - y0) / sy) * 0.92]);
}

export const nxTreePanel: Panel = {
    id: 'nxtree',
    title: 'nx 树',
    view(form: Form): Reply {
        const c = compute(form);
        const split = flag(form, 'split', true);
        const blocks: Reply['view']['blocks'] = [
            { kind: 'section', title: '几何' },
            { kind: 'form', fields: [...tripleFields(form, 'counts', '每轴点数', DEFAULT_SPEC.counts), ...tripleFields(form, 'spacing', '间距', DEFAULT_SPEC.spacing)] },
            { kind: 'form', fields: [...tripleFields(form, 'center', '中心', DEFAULT_SPEC.center), ...tripleFields(form, 'helper', '辅助实体位置', DEFAULT_SPEC.helperPos)] },
            { kind: 'form', fields: [f('yaw', '偏航标签', form.yaw ?? DEFAULT_SPEC.yawTag), f('pitch', '俯仰标签', form.pitch ?? DEFAULT_SPEC.pitchTag)] },
            { kind: 'form', fields: [f('action', '最终动作', form.action ?? DEFAULT_SPEC.action)] },
            { kind: 'note', tone: c.tone, text: c.status.join('\n') },
        ];
        if (c.bounds) blocks.push({ kind: 'note', tone: 'muted', text: `范围 ${c.bounds}` });
        if (c.command) {
            blocks.push(
                { kind: 'section', title: '生成的命令' },
                { kind: 'text', value: `/${c.command}`, mono: true },
                { kind: 'form', fields: [f('split', '按 100 字符折行', split ? '1' : '0', 'check')] },
                { kind: 'actions', items: [{ key: 'insertCmd', label: '插入到编辑器', primary: true }] },
                { kind: 'section', title: '辅助实体' },
                { kind: 'text', value: c.entities, mono: true },
                { kind: 'actions', items: [{ key: 'insertEnt', label: '插入辅助实体' }] },
            );
        }
        if (c.levels.length) {
            blocks.push({
                kind: 'table',
                head: ['#', '轴', '步长'],
                rows: c.levels.map((l, i) => [String(i + 1), l.axis, String(l.step)]),
            });
        }
        if (c.points.length) {
            blocks.push(
                { kind: 'section', title: '预览' },
                { kind: 'plot', title: '俯视 X–Z', points: scatter(c.points, 0, 2), xLabel: 'x', yLabel: 'z' },
                { kind: 'plot', title: '侧视 X–Y', points: scatter(c.points, 0, 1), xLabel: 'x', yLabel: 'y' },
            );
        }
        const reply: Reply = { view: { id: 'nxtree', title: 'nx 树', blocks } };
        if (!c.ok && c.command) reply.toast = c.status[0] ?? '';
        return reply;
    },
    // 动作在 index.ts 里统一处理：insertCmd / insertEnt。
};

export function nxTreeInsert(form: Form, what: string): string | null {
    const c = compute(form);
    if (!c.command) return null;
    if (what === 'ent') return c.entities;
    return flag(form, 'split', true) ? wrapCommand(`/${c.command}`, 100).join('\n') : `/${c.command}`;
}
