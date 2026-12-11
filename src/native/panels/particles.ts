import type { Vec3 } from '../../language/types.ts';
import {
    fitAround,
    gridLines,
    idColor,
    niceStep,
    particlesFrom,
    project,
    pxPerUnit,
    withinRadius,
    type Plane,
    type View,
    type Window,
} from '../../plugins/particles/project.ts';
import { flag, f, num, type Form, type Panel, type Reply } from './types.ts';
import { simRef } from './sim.ts';

const W = 1000;
const H = 750;
const DRAW_LIMIT = 50000;

const windowOf = (form: Form): Window => {
    switch (form.win ?? 'all') {
        case 'now':
            return { kind: 'last', ticks: 0 };
        case '5':
            return { kind: 'last', ticks: 5 };
        case '20':
            return { kind: 'last', ticks: 20 };
        default:
            return { kind: 'all' };
    }
};

const viewOf = (form: Form): View => ({
    yaw: num(form, 'view.yaw', 0.6) || 0.6,
    pitch: num(form, 'view.pitch', 0.45) || 0.45,
    zoom: Math.max(0.05, Math.min(200, num(form, 'view.zoom', 1) || 1)),
});

interface Picked {
    id: string;
    pos: Vec3;
    tick: number;
}

function pickedOf(form: Form): Picked | null {
    const raw = form.picked;
    if (!raw) return null;
    try {
        const p = JSON.parse(raw) as Picked;
        return Array.isArray(p.pos) && p.pos.length === 3 ? p : null;
    } catch {
        return null;
    }
}

export const particlesPanel: Panel = {
    id: 'particles',
    title: '粒子',
    view(form: Form): Reply {
        const sim = simRef;
        if (!sim) return { view: { id: 'particles', title: '粒子', blocks: [{ kind: 'note', tone: 'bad', text: '还没有加载脚本' }] } };
        const view = viewOf(form);
        const regionOn = flag(form, 'region.on', false);
        const c = ['x', 'y', 'z'].map((a) => num(form, `region.${a}`, 0));
        const r = num(form, 'region.r', 16);
        const all = particlesFrom(sim.events, windowOf(form), sim.tick);
        const filtered = regionOn && c.every((v) => Number.isFinite(v)) && Number.isFinite(r)
            ? all.filter((p) => withinRadius(p.pos, c as Vec3, r))
            : all;
        const fit = fitAround(filtered.map((p) => p.pos), null);
        const step = Math.max(1, Math.ceil(filtered.length / DRAW_LIMIT));
        const dots = filtered
            .filter((_, i) => i % step === 0)
            .map((p) => ({ p, q: project(p.pos, fit.center, view, W, H, fit.radius) }))
            .sort((a, b) => b.q.depth - a.q.depth)
            .map(({ p, q }) => ({
                x: q.x / W,
                y: q.y / H,
                r: Math.max(0.004, (0.006 * (flag(form, 'fixed', false) ? 1 : q.scale)) * (filtered.length > 2000 ? 0.55 : 1)),
                color: idColor(p.id),
                depth: q.depth,
            }));

        const segs: { x1: number; y1: number; x2: number; y2: number; color: string; width?: number }[] = [];
        if (flag(form, 'grid', true)) {
            const plane = (form.plane ?? 'xz') as Plane;
            const gstep = niceStep(pxPerUnit(view, W, H, fit.radius));
            for (const l of gridLines(fit.center, gstep, 20, plane)) {
                const a = project(l.a, fit.center, view, W, H, fit.radius);
                const b = project(l.b, fit.center, view, W, H, fit.radius);
                segs.push({ x1: a.x / W, y1: a.y / H, x2: b.x / W, y2: b.y / H, color: l.origin ? '#6a5a2a' : l.major ? '#3c3c3c' : '#262626', width: 1 });
            }
        }
        const axis = (to: Vec3, color: string) => {
            const a = project(fit.center, fit.center, view, W, H, fit.radius);
            const b = project([fit.center[0] + to[0] * fit.radius, fit.center[1] + to[1] * fit.radius, fit.center[2] + to[2] * fit.radius], fit.center, view, W, H, fit.radius);
            segs.push({ x1: a.x / W, y1: a.y / H, x2: b.x / W, y2: b.y / H, color, width: 1.5 });
        };
        axis([1, 0, 0], '#a44');
        axis([0, 1, 0], '#4a4');
        axis([0, 0, 1], '#46c');

        const labels: { x: number; y: number; text: string; color?: string }[] = [];
        const picked = pickedOf(form);
        if (picked) {
            const q = project(picked.pos, fit.center, view, W, H, fit.radius);
            labels.push({ x: q.x / W, y: q.y / H, text: `${picked.pos.map((v) => Math.round(v * 1000) / 1000).join(', ')}`, color: '#ffffff' });
        }

        const counts = new Map<string, number>();
        for (const p of filtered) counts.set(p.id, (counts.get(p.id) ?? 0) + 1);
        const legend = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);

        const blocks: Reply['view']['blocks'] = [
            { kind: 'form', fields: [
                f('win', '时间窗', form.win ?? 'all', 'select', {
                    options: [
                        { value: 'all', label: '全部' },
                        { value: 'now', label: '本刻' },
                        { value: '5', label: '最近 5 刻' },
                        { value: '20', label: '最近 20 刻' },
                    ],
                }),
                f('plane', '网格平面', form.plane ?? 'xz', 'select', {
                    options: [
                        { value: 'xz', label: 'XZ' },
                        { value: 'xy', label: 'XY' },
                        { value: 'yz', label: 'YZ' },
                    ],
                }),
                f('size', '点大小', form.size ?? '3', 'num'),
                f('grid', '网格', flag(form, 'grid', true) ? '1' : '0', 'check'),
                f('fixed', '固定点大小', flag(form, 'fixed', false) ? '1' : '0', 'check'),
            ] },
            { kind: 'actions', items: [
                { key: 'resetView', label: '复位视角' },
                { key: 'front', label: '正视' },
                { key: 'top', label: '俯视' },
                { key: 'side', label: '侧视' },
            ] },
            { kind: 'note', tone: 'muted', text: `${filtered.length} 个粒子${filtered.length > DRAW_LIMIT ? `（按 ${step} 取样绘制）` : ''}${regionOn ? ' · 已按区域过滤' : ''}` },
            { kind: 'scene', aspect: 0.6, dots, segs, labels },
        ];
        if (legend.length) {
            blocks.push({ kind: 'note', tone: 'muted', text: legend.map(([id, n]) => `${id} × ${n}`).join('   ') });
        }
        blocks.push(
            { kind: 'section', title: '区域过滤' },
            { kind: 'form', fields: [
                f('region.on', '只看一个球体范围', regionOn ? '1' : '0', 'check'),
                f('region.x', 'x', form['region.x'] ?? '0', 'num'),
                f('region.y', 'y', form['region.y'] ?? '0', 'num'),
                f('region.z', 'z', form['region.z'] ?? '0', 'num'),
                f('region.r', '半径', form['region.r'] ?? '16', 'num'),
            ] },
            { kind: 'note', tone: 'muted', text: '在图上拖动旋转，双指缩放；点一个点看它的坐标。' },
        );
        return { view: { id: 'particles', title: '粒子', blocks } };
    },
};

export function particlesAction(form: Form, action: string, data?: { dx?: number; dy?: number; zoom?: number; x?: number; y?: number }): Reply | null {
    const sim = simRef;
    if (!sim) return null;
    const view = viewOf(form);
    const patch: Record<string, string> = {};
    if (action === 'orbit') {
        const yaw = view.yaw - (data?.dx ?? 0) * 0.01;
        const pitch = Math.max(-Math.PI / 2 + 0.02, Math.min(Math.PI / 2 - 0.02, view.pitch + (data?.dy ?? 0) * 0.01));
        patch['view.yaw'] = String(yaw);
        patch['view.pitch'] = String(pitch);
    } else if (action === 'zoom') {
        patch['view.zoom'] = String(Math.max(0.05, Math.min(200, view.zoom * (1 + (data?.zoom ?? 0)))));
    } else if (action === 'resetView') {
        patch['view.yaw'] = '0.6';
        patch['view.pitch'] = '0.45';
        patch['view.zoom'] = '1';
    } else if (action === 'front') {
        patch['view.yaw'] = '0';
        patch['view.pitch'] = '0';
    } else if (action === 'top') {
        patch['view.yaw'] = '0';
        patch['view.pitch'] = String(Math.PI / 2 - 0.02);
    } else if (action === 'side') {
        patch['view.yaw'] = String(Math.PI / 2);
        patch['view.pitch'] = '0';
    } else if (action === 'pick') {
        const all = particlesFrom(sim.events, windowOf(form), sim.tick);
        const regionOn = flag(form, 'region.on', false);
        const c = ['x', 'y', 'z'].map((a) => num(form, `region.${a}`, 0));
        const r = num(form, 'region.r', 16);
        const filtered = regionOn && c.every((v) => Number.isFinite(v)) ? all.filter((p) => withinRadius(p.pos, c as Vec3, r)) : all;
        const fit = fitAround(filtered.map((p) => p.pos), null);
        const px = (data?.x ?? 0) * W;
        const py = (data?.y ?? 0) * H;
        let best: { p: (typeof filtered)[number]; d: number } | null = null;
        const step = Math.max(1, Math.ceil(filtered.length / DRAW_LIMIT));
        for (let i = 0; i < filtered.length; i += step) {
            const p = filtered[i];
            const q = project(p.pos, fit.center, view, W, H, fit.radius);
            const d = Math.hypot(q.x - px, q.y - py);
            if (!best || d < best.d) best = { p, d };
        }
        if (best && best.d < 24) patch.picked = JSON.stringify({ id: best.p.id, pos: best.p.pos, tick: best.p.tick });
        else patch.picked = '';
    } else {
        return null;
    }
    const reply = particlesPanel.view({ ...form, ...patch });
    return { ...reply, formPatch: patch };
}
