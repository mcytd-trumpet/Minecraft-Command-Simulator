import { AIR } from '../../engine/world.ts';
import { normalizeStructureName, type StructureTemplate } from '../../engine/structure.ts';
import { importMcstructure, exportMcstructure } from '../../nbt/mcstructure.ts';
import { bdxToCells, buildBdx, cellsToTemplate, parseBdx, templateCells } from '../../bdx/bdx.ts';
import { cellsToMcsim } from '../../convert/to-mcsim.ts';
import { entityCommandCells } from '../../bdx/entity-commands.ts';
import { SceneExportError, exportScene, exportSceneBlocks } from '../../engine/scene-export.ts';
import { fromBase64, toBase64 } from './base64.ts';
import { f, flag, type Form, type Panel, type Reply } from './types.ts';
import { bindSim, simRef } from './sim.ts';

const libraryName = (file: string) => normalizeStructureName(file.replace(/\.(mcstructure|bdx)$/i, '').replace(/\s+/g, '_'));
const base = (p: number[]) => `基点 ${p.join(', ')}`;

interface Row {
    key: string;
    name: string;
    kind: 'disk' | 'memory';
    tpl: StructureTemplate;
}

function rows(): Row[] {
    const sim = simRef;
    if (!sim) return [];
    return [
        ...[...sim.library].map(([name, tpl]) => ({ key: `disk:${name}`, name, kind: 'disk' as const, tpl })),
        ...[...sim.world.structures].map(([name, tpl]) => ({ key: `memory:${name}`, name, kind: 'memory' as const, tpl })),
    ];
}

function find(key: string): Row | null {
    const sim = simRef;
    if (!sim) return null;
    const i = key.indexOf(':');
    const kind = key.slice(0, i);
    const name = key.slice(i + 1);
    const map = kind === 'disk' ? sim.library : sim.world.structures;
    const tpl = map.get(name);
    return tpl ? { key, name, kind: kind as 'disk' | 'memory', tpl } : null;
}

let message = '';
let messageTone: 'ok' | 'bad' | 'muted' = 'muted';

export const structuresPanel: Panel = {
    id: 'structures',
    title: '结构',
    view(form: Form): Reply {
        const sim = simRef;
        if (!sim) return { view: { id: 'structures', title: '结构', blocks: [{ kind: 'note', tone: 'bad', text: '还没有加载脚本' }] } };
        const addLib = flag(form, 'addLib', true);
        const entityCmds = flag(form, 'entityCmds', true);
        const selfDestruct = flag(form, 'selfDestruct', true);
        const fills = flag(form, 'fills', true);
        const withEntities = flag(form, 'withEntities', true);
        const list = rows();
        const blocks: Reply['view']['blocks'] = [
            { kind: 'actions', items: [
                { key: 'import', label: '导入 .mcstructure / .bdx', primary: true },
                { key: 'scene', label: '导出场景 .mcstructure' },
                { key: 'sceneBdx', label: '导出场景 .bdx' },
                { key: 'toScript', label: '导入并转成脚本' },
            ] },
            { kind: 'form', fields: [
                f('addLib', '场景也存进结构库', addLib ? '1' : '0', 'check'),
                f('entityCmds', '实体转成命令链（BDX）', entityCmds ? '1' : '0', 'check'),
                f('selfDestruct', '命令链跑完自毁', selfDestruct ? '1' : '0', 'check'),
                f('fills', '转脚本时合并 fill', fills ? '1' : '0', 'check'),
                f('withEntities', '转脚本时带实体', withEntities ? '1' : '0', 'check'),
            ] },
        ];
        if (message) blocks.push({ kind: 'note', tone: messageTone, text: message });
        if (!list.length) {
            blocks.push({ kind: 'note', tone: 'muted', text: '结构库是空的。用脚本里的 struct 命令保存，或从文件导入。' });
        }
        for (const r of list) {
            const solid = r.tpl.blocks.filter((b) => b.id !== AIR).length;
            blocks.push(
                { kind: 'section', title: `${r.name}  [${r.kind === 'disk' ? '库' : '运行时'}]` },
                { kind: 'note', tone: 'muted', text: `${r.tpl.size.join(' x ')} · ${solid} 个方块 · ${r.tpl.entities.length} 个实体 · ${base(r.tpl.origin)}` },
                { kind: 'actions', items: [
                    { key: `save:${r.key}`, label: '导出 .mcstructure' },
                    { key: `bdx:${r.key}`, label: '导出 .bdx' },
                    { key: `script:${r.key}`, label: '转成脚本' },
                    { key: `del:${r.key}`, label: '删除' },
                ] },
            );
        }
        return { view: { id: 'structures', title: '结构', blocks } };
    },
};

function decode(form: Form, data?: { name?: string; base64?: string }): { name: string; cells: ReturnType<typeof bdxToCells>['cells']; tpl: StructureTemplate; warnings: string[] } | null {
    if (!data?.base64) {
        message = '没有收到文件内容。';
        messageTone = 'bad';
        return null;
    }
    try {
        const bytes = fromBase64(data.base64);
        const name = data.name ?? 'structure';
        if (/\.bdx$/i.test(name)) {
            const r = bdxToCells(parseBdx(bytes));
            return { name, cells: r.cells, tpl: cellsToTemplate(r.cells), warnings: r.warnings };
        }
        const tpl = importMcstructure(bytes);
        return { name, cells: templateCells(tpl), tpl, warnings: [] };
    } catch (e) {
        message = `导入失败：${(e as Error).message}`;
        messageTone = 'bad';
        return null;
    }
}

/** 面板动作。返回 null 表示这个动作不归这里管。 */
export function structuresAction(form: Form, action: string, data?: { name?: string; base64?: string }): Reply | null {
    const sim = simRef;
    if (!sim) return null;
    if (action === 'import') return { view: structuresPanel.view(form).view, open: 'structure', openAction: 'imported' };
    if (action === 'toScript') return { view: structuresPanel.view(form).view, open: 'structure', openAction: 'importedScript' };
    if (action === 'imported' || action === 'importedScript') {
        const got = decode(form, data);
        if (!got) return { view: structuresPanel.view(form).view };
        if (action === 'importedScript') {
            const r = cellsToMcsim(got.cells, got.tpl.entities, {
                offset: [0, 0, 0],
                fills: flag(form, 'fills', true),
                entities: flag(form, 'withEntities', true),
                source: got.name,
                warnings: got.warnings,
            });
            message = `已转成脚本：${r.stats.blocks} 个方块、${r.stats.chains} 条链`;
            messageTone = 'ok';
            return { view: structuresPanel.view(form).view, insert: r.text };
        }
        const name = libraryName(got.name);
        sim.library.set(name, got.tpl);
        message = `已导入 ${name}${got.warnings.length ? `（${got.warnings.length} 条提示）` : ''}`;
        messageTone = 'ok';
        return { view: structuresPanel.view(form).view, toast: message };
    }
    if (action === 'scene' || action === 'sceneBdx') {
        try {
            if (action === 'scene') {
                const r = exportScene(sim.program);
                if (flag(form, 'addLib', true)) sim.library.set(libraryName('scene'), r.template);
                const blocks = r.template.blocks.filter((b) => b.id !== AIR).length;
                message = `场景已导出：${r.template.size.join(' x ')} · ${blocks} 个方块 · ${base(r.template.origin)}`;
                messageTone = 'ok';
                return { view: structuresPanel.view(form).view, save: { name: 'scene.mcstructure', base64: toBase64(exportMcstructure(r.template)) } };
            }
            const r = exportSceneBlocks(sim.program);
            let all = r.cells;
            if (flag(form, 'entityCmds', true)) {
                const live = r.entities.filter((e) => e.type !== 'minecraft:player');
                if (live.length) {
                    const { entityCommandCells } = requireEntityCells();
                    const maxZ = Math.max(0, ...all.map((c) => c.pos[2]), ...live.map((e) => Math.floor(e.pos[2])));
                    const h = entityCommandCells(live, { start: [0, 0, maxZ + 2], selfDestruct: flag(form, 'selfDestruct', true) });
                    all = [...all, ...h.cells];
                }
            }
            const { content, stats } = buildBdx(all);
            message = `场景已导出：${stats.blocks} 个方块、${stats.commandBlocks} 个命令方块`;
            messageTone = 'ok';
            return { view: structuresPanel.view(form).view, save: { name: 'scene.bdx', base64: toBase64(content) } };
        } catch (e) {
            message = e instanceof SceneExportError ? `场景导出失败：${e.message}` : `场景导出失败：${(e as Error).message}`;
            messageTone = 'bad';
            return { view: structuresPanel.view(form).view, jump: e instanceof SceneExportError ? e.line ?? undefined : undefined };
        }
    }
    if (action.startsWith('save:')) {
        const r = find(action.slice(5));
        if (!r) return null;
        try {
            const content = exportMcstructure(r.tpl);
            message = `已导出 ${r.name}.mcstructure（${base(r.tpl.origin)}）`;
            messageTone = 'ok';
            return { view: structuresPanel.view(form).view, save: { name: `${r.name.replace(/^.*:/, '')}.mcstructure`, base64: toBase64(content) } };
        } catch (e) {
            message = `导出失败：${(e as Error).message}`;
            messageTone = 'bad';
            return { view: structuresPanel.view(form).view };
        }
    }
    if (action.startsWith('bdx:')) {
        const r = find(action.slice(4));
        if (!r) return null;
        const { content, stats } = buildBdx(templateCells(r.tpl));
        message = `已导出 ${r.name}.bdx：${stats.blocks} 个方块、${stats.commandBlocks} 个命令方块`;
        messageTone = 'ok';
        return { view: structuresPanel.view(form).view, save: { name: `${r.name.replace(/^.*:/, '')}.bdx`, base64: toBase64(content) } };
    }
    if (action.startsWith('script:')) {
        const r = find(action.slice(7));
        if (!r) return null;
        const out = cellsToMcsim(templateCells(r.tpl), r.tpl.entities, {
            offset: [0, 0, 0],
            fills: flag(form, 'fills', true),
            entities: flag(form, 'withEntities', true),
            source: r.name,
            warnings: [],
        });
        message = `${r.name} 已转成脚本：${out.stats.blocks} 个方块、${out.stats.chains} 条链`;
        messageTone = 'ok';
        return { view: structuresPanel.view(form).view, insert: out.text };
    }
    if (action.startsWith('del:')) {
        const r = find(action.slice(4));
        if (!r) return null;
        (r.kind === 'disk' ? sim.library : sim.world.structures).delete(r.name);
        message = `已删除 ${r.name}`;
        messageTone = 'muted';
        return { view: structuresPanel.view(form).view };
    }
    return null;
}

/** 延迟引用，避免面板在只读世界时把 BDX 的实体转换也拖进主 bundle。 */
function requireEntityCells() {
    return { entityCommandCells };
}

export { bindSim };
