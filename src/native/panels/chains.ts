import type { Vec3 } from '../../language/types.ts';
import { blockFaces, collectBlocks, linksOf, type BlockInfo } from '../../plugins/chains/model.ts';
import { KINDS } from '../../plugins/chains/textures.ts';
import { fitAround, project } from '../../plugins/particles/project.ts';
import { flag, f, num, type Form, type Panel, type Reply } from './types.ts';
import { simRef } from './sim.ts';

const W = 1000;
const H = 750;
const LIGHT: Vec3 = [-0.35, 0.86, -0.38];

const viewOf = (form: Form) => ({
    yaw: num(form, 'view.yaw', 0.6) || 0.6,
    pitch: Number.isFinite(num(form, 'view.pitch', -0.5)) ? num(form, 'view.pitch', -0.5) : -0.5,
    zoom: Math.max(0.05, Math.min(50, num(form, 'view.zoom', 1) || 1)),
});

function shade(base: number[], n: Vec3): string {
    const l = Math.max(0.35, Math.min(1.25, n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]));
    const rgb = base.map((c) => Math.max(0, Math.min(255, Math.round(c * l))));
    return `#${rgb.map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

/** 相机空间里法线的 z 分量：负数表示这个面朝向相机。 */
function facingCamera(n: Vec3, view: { yaw: number; pitch: number }): boolean {
    const cy = Math.cos(view.yaw);
    const sy = Math.sin(view.yaw);
    const cp = Math.cos(view.pitch);
    const sp = Math.sin(view.pitch);
    const z1 = n[0] * sy + n[2] * cy;
    const z2 = n[1] * sp + z1 * cp;
    return z2 < 0.02;
}

function sceneOf(blocks: BlockInfo[], all: BlockInfo[], form: Form, view: { yaw: number; pitch: number; zoom: number }) {
    const center = fitAround(blocks.map((b) => [b.pos[0] + 0.5, b.pos[1] + 0.5, b.pos[2] + 0.5] as Vec3), null);
    const radius = center.radius + 1;
    const polys: { pts: number[][]; fill: string; stroke?: string; depth: number }[] = [];
    const selected = form.selected ?? '';
    const ran = flag(form, 'ran', true);
    const ranKeys = safeRan();

    blocks.forEach((b, i) => {
        const palette = KINDS[b.kind];
        const faces = blockFaces(b, i);
        for (const face of faces) {
            if (!facingCamera(face.normal, view)) continue;
            const q = face.corners.map((p) => project(p, center.center, view, W, H, radius));
            const depth = q.reduce((s, p) => s + p.depth, 0) / q.length;
            const lit = shade(palette.base, face.normal);
            const stroke = b.key === selected ? '#ffffff' : undefined;
            polys.push({
                pts: q.map((p) => [p.x / W, p.y / H]),
                fill: ranKeys.has(b.key) && ran ? tint(palette, face.role) : lit,
                ...(stroke ? { stroke } : {}),
                depth,
            });
        }
    });
    polys.sort((a, b) => b.depth - a.depth);

    const segs: { x1: number; y1: number; x2: number; y2: number; color: string; width?: number }[] = [];
    if (flag(form, 'arrows', true)) {
        for (const l of linksOf(all)) {
            const a = project([l.from[0] + 0.5, l.from[1] + 0.5, l.from[2] + 0.5], center.center, view, W, H, radius);
            const b = project([l.to[0] + 0.5, l.to[1] + 0.5, l.to[2] + 0.5], center.center, view, W, H, radius);
            segs.push({ x1: a.x / W, y1: a.y / H, x2: b.x / W, y2: b.y / H, color: l.kind === 'trigger' ? '#e0b050' : '#b05050', width: 1.6 });
        }
    }
    return { polys, segs, center: center.center, radius };
}

function tint(palette: { base: number[]; light: number[] }, role: string): string {
    const c = role === 'front' ? palette.light : palette.base;
    return `#${c.map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

function safeRan(): Set<string> {
    try {
        return new Set(simRef?.ranLastTick() ?? []);
    } catch {
        return new Set();
    }
}

export const chainsPanel: Panel = {
    id: 'chains',
    title: '命令方块',
    view(form: Form): Reply {
        const sim = simRef;
        if (!sim) return { view: { id: 'chains', title: '命令方块', blocks: [{ kind: 'note', tone: 'bad', text: '还没有加载脚本' }] } };
        const view = viewOf(form);
        const all = collectBlocks(sim);
        const chains = [...new Set(all.map((b) => b.chain).filter((c): c is string => !!c))];
        const layers = [...new Set(all.map((b) => b.pos[1]))].sort((a, b) => a - b);
        const chain = form.chain ?? '';
        const layerRaw = form.layer ?? '';
        const layer = layerRaw === '' ? null : Number(layerRaw);
        const shown = all.filter((b) => (!chain || b.chain === chain) && (layer === null || b.pos[1] === layer));
        const blocks: Reply['view']['blocks'] = [
            { kind: 'form', fields: [
                f('chain', '链', chain, 'select', {
                    options: [{ value: '', label: '全部链' }, ...chains.map((c) => ({ value: c, label: c }))],
                }),
                f('layer', '层（y）', layerRaw, 'select', {
                    options: [{ value: '', label: '全部' }, ...layers.map((y) => ({ value: String(y), label: `y = ${y}` }))],
                }),
                f('arrows', '触发箭头', flag(form, 'arrows', true) ? '1' : '0', 'check'),
                f('ran', '高亮本刻执行', flag(form, 'ran', true) ? '1' : '0', 'check'),
            ] },
        ];
        if (!all.length) {
            blocks.push({ kind: 'note', tone: 'muted', text: '世界里还没有命令方块。脚本里用 cb(...) 或 chain 声明。' });
            return { view: { id: 'chains', title: '命令方块', blocks } };
        }
        if (!shown.length) {
            blocks.push({ kind: 'note', tone: 'warn', text: '当前筛选下没有方块。' });
            return { view: { id: 'chains', title: '命令方块', blocks } };
        }
        const scene = sceneOf(shown, all, form, view);
        blocks.push(
            { kind: 'actions', items: [
                { key: 'resetView', label: '复位视角' },
                { key: 'top', label: '俯视' },
                { key: 'front', label: '正视' },
                { key: 'side', label: '侧视' },
            ] },
            { kind: 'note', tone: 'muted', text: `${shown.length} 个命令方块（共 ${all.length}）· yaw ${view.yaw.toFixed(2)} pitch ${view.pitch.toFixed(2)}` },
            { kind: 'scene', aspect: 0.6, polys: scene.polys, segs: scene.segs },
        );
        const sel = shown.find((b) => b.key === (form.selected ?? ''));
        if (sel) {
            blocks.push(
                { kind: 'section', title: `${sel.kind === 'impulse' ? '脉冲' : sel.kind === 'chain' ? '连锁' : '循环'}方块 ${sel.pos.join(', ')}` },
                { kind: 'note', tone: 'muted', text: `朝向 ${sel.facing}${sel.conditional ? ' · 有条件' : ''}${sel.delay ? ` · 延迟 ${sel.delay}` : ''} · ${sel.power === 'always_on' ? '常开' : '需红石'}${sel.chain ? ` · 链 ${sel.chain} 第 ${sel.index + 1} 个` : ''}` },
                { kind: 'text', value: sel.command ? `/${sel.command}` : '（空命令方块）', mono: true },
                { kind: 'actions', items: [{ key: 'clearSel', label: '取消选中' }] },
            );
        } else {
            blocks.push({ kind: 'note', tone: 'muted', text: '点一个方块看它的命令；拖动旋转。' });
        }
        return { view: { id: 'chains', title: '命令方块', blocks } };
    },
};

export function chainsAction(form: Form, action: string, data?: { dx?: number; dy?: number; zoom?: number; x?: number; y?: number }): Reply | null {
    const sim = simRef;
    if (!sim) return null;
    const view = viewOf(form);
    const patch: Record<string, string> = {};
    if (action === 'orbit') {
        patch['view.yaw'] = String(view.yaw - (data?.dx ?? 0) * 0.01);
        patch['view.pitch'] = String(Math.max(-Math.PI / 2 + 0.02, Math.min(Math.PI / 2 - 0.02, view.pitch + (data?.dy ?? 0) * 0.01)));
    } else if (action === 'zoom') {
        patch['view.zoom'] = String(Math.max(0.05, Math.min(50, view.zoom * (1 + (data?.zoom ?? 0)))));
    } else if (action === 'resetView') {
        patch['view.yaw'] = '0.6';
        patch['view.pitch'] = '-0.5';
        patch['view.zoom'] = '1';
    } else if (action === 'top') {
        patch['view.yaw'] = '0';
        patch['view.pitch'] = String(-Math.PI / 2 + 0.02);
    } else if (action === 'front') {
        patch['view.yaw'] = '0';
        patch['view.pitch'] = '0';
    } else if (action === 'side') {
        patch['view.yaw'] = String(Math.PI / 2);
        patch['view.pitch'] = '0';
    } else if (action === 'clearSel') {
        patch.selected = '';
    } else if (action === 'pick') {
        const all = collectBlocks(sim);
        const chain = form.chain ?? '';
        const layerRaw = form.layer ?? '';
        const layer = layerRaw === '' ? null : Number(layerRaw);
        const shown = all.filter((b) => (!chain || b.chain === chain) && (layer === null || b.pos[1] === layer));
        const fit = fitAround(shown.map((b) => [b.pos[0] + 0.5, b.pos[1] + 0.5, b.pos[2] + 0.5] as Vec3), null);
        const px = (data?.x ?? 0) * W;
        const py = (data?.y ?? 0) * H;
        let best: { b: BlockInfo; d: number } | null = null;
        for (const b of shown) {
            const q = project([b.pos[0] + 0.5, b.pos[1] + 0.5, b.pos[2] + 0.5], fit.center, view, W, H, fit.radius + 1);
            const d = Math.hypot(q.x - px, q.y - py);
            if (!best || d < best.d) best = { b, d };
        }
        if (best && best.d < 40) patch.selected = best.b.key;
        else patch.selected = '';
    } else {
        return null;
    }
    const reply = chainsPanel.view({ ...form, ...patch });
    return { ...reply, formPatch: patch };
}
