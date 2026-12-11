import type { Vec3 } from '../../language/types.ts';
import {
    DEFAULT_SET_ANIMATION,
    DEFAULT_SET_CONTROLLER,
    DEFAULT_TAG,
    FMBE_VERSIONS,
    commandsScript,
    fillItemCommand,
    foxScript,
    foxSetupCommands,
    parseCustomPrerequisite,
    prerequisiteCommands,
    prerequisiteScript,
    readTransform,
    selectorFor,
    transformCommand,
    variablesFor,
    type FmbeVersion,
    type FoxSpec,
} from '../../plugins/fmbe/core.ts';
import { evaluate, fmtValue, MolangError, parseMolang } from '../../engine/molang.ts';
import { f, flag, num, str, triple, tripleFields, type Form, type Panel, type Reply } from './types.ts';
import { simRef } from './sim.ts';

const VERSIONS: { value: FmbeVersion; label: string }[] = [
    { value: 'standard', label: '标准版' },
    { value: 'ex3d', label: 'EX 3D' },
    { value: 'ex2d', label: 'EX 2D' },
    { value: 'exitems', label: 'EX 物品' },
];

const versionOf = (form: Form): FmbeVersion => (FMBE_VERSIONS.includes(str(form, 'ver', 'standard') as FmbeVersion) ? (str(form, 'ver', 'standard') as FmbeVersion) : 'standard');

const specOf = (form: Form): FoxSpec => ({
    name: str(form, 'fox.name', 'wiki:fmbe'),
    tag: str(form, 'tag', DEFAULT_TAG),
    handle: str(form, 'fox.handle', 'fmbe1'),
    item: str(form, 'fox.item', 'minecraft:stone'),
    adult: flag(form, 'fox.adult', true),
    mode: str(form, 'fox.mode', 'scene') === 'commands' ? 'commands' : 'scene',
    position: triple(form, 'fox.pos', [0, 65, 0]),
});

let message = '';
let tone: 'ok' | 'warn' | 'bad' | 'muted' = 'muted';

function attempt(work: () => string): string | null {
    try {
        const r = work();
        tone = 'ok';
        message = r;
        return r;
    } catch (e) {
        tone = 'bad';
        message = (e as Error).message;
        return null;
    }
}

function runAll(commands: string[]): string {
    const sim = simRef;
    if (!sim) throw new Error('还没有加载脚本');
    let failed = 0;
    for (const c of commands) if (!sim.runCommand(`/${c}`, null, [0, 64, 0])) failed++;
    if (failed) throw new Error(`${failed} / ${commands.length} 条命令失败，看执行记录`);
    return `已在仿真里执行 ${commands.length} 条命令`;
}

export const fmbePanel: Panel = {
    id: 'fmbe',
    title: 'FMBE',
    view(form: Form): Reply {
        const sim = simRef;
        if (!sim) return { view: { id: 'fmbe', title: 'FMBE', blocks: [{ kind: 'note', tone: 'bad', text: '还没有加载脚本' }] } };
        const tag = str(form, 'tag', DEFAULT_TAG);
        const version = versionOf(form);
        const chainName = str(form, 'chain', 'fmbe_render');
        const spec = specOf(form);
        const variables = variablesFor(version);
        const selector = str(form, 'tr.selector', selectorFor(tag));
        const values: Record<string, number> = {};
        for (const v of variables) {
            if (!flag(form, `on.${v.name}`, false)) continue;
            const n = num(form, `val.${v.name}`, v.default);
            if (Number.isFinite(n)) values[v.name] = n;
        }
        let transform = '';
        try {
            transform = `/${transformCommand({
                selector,
                values,
                animation: str(form, 'tr.anim', DEFAULT_SET_ANIMATION),
                controller: str(form, 'tr.ctrl', DEFAULT_SET_CONTROLLER),
            })}`;
        } catch (e) {
            transform = (e as Error).message;
        }

        const blocks: Reply['view']['blocks'] = [];
        if (message) blocks.push({ kind: 'note', tone, text: message });
        blocks.push(
            { kind: 'section', title: '前置动画链' },
            { kind: 'form', fields: [
                f('tag', '狐狸的标签', tag),
                f('chain', '链名', chainName),
                f('ver', '版本', version, 'select', { options: VERSIONS }),
            ] },
            { kind: 'actions', items: [
                { key: 'preqInsert', label: '插入前置链', primary: true },
                { key: 'preqRun', label: '马上跑一次' },
            ] },
            { kind: 'note', tone: 'muted', text: `${prerequisiteCommands(tag, version).length} 条 playanimation，循环方块执行` },
            { kind: 'section', title: '自己粘贴前置' },
            { kind: 'form', fields: [f('custom', '每行一条 playanimation', str(form, 'custom'), 'text', { rows: 3 })] },
            { kind: 'actions', items: [
                { key: 'customInsert', label: '插入粘贴的链' },
                { key: 'customRun', label: '马上跑一次' },
            ] },
            { kind: 'section', title: '生成狐狸' },
            { kind: 'form', fields: [
                f('fox.name', '名字', spec.name),
                ...tripleFields(form, 'fox.pos', '位置', [0, 65, 0]),
                f('fox.item', '手上物品', spec.item),
                f('fox.handle', '场景句柄', spec.handle),
                f('fox.adult', '成年', spec.adult ? '1' : '0', 'check'),
                f('fox.mode', '写法', spec.mode, 'select', {
                    options: [
                        { value: 'scene', label: '场景声明（ent/item）' },
                        { value: 'commands', label: '命令链（summon/replaceitem）' },
                    ],
                }),
            ] },
            { kind: 'actions', items: [
                { key: 'foxInsert', label: '插入脚本' },
                { key: 'foxRun', label: '马上创建' },
            ] },
            { kind: 'section', title: '换手上的物品' },
            { kind: 'form', fields: [
                f('fill.sel', '目标', str(form, 'fill.sel', selectorFor(tag))),
                f('fill.item', '物品', str(form, 'fill.item', 'minecraft:gold_block')),
            ] },
            { kind: 'actions', items: [
                { key: 'fillRun', label: '马上换' },
                { key: 'fillInsert', label: '插入命令' },
                { key: 'fillAll', label: '选中全部狐狸' },
            ] },
            { kind: 'section', title: '变量变换' },
            { kind: 'form', fields: [
                f('tr.selector', '目标', selector),
                f('tr.anim', '动画', str(form, 'tr.anim', DEFAULT_SET_ANIMATION)),
                f('tr.ctrl', '控制器', str(form, 'tr.ctrl', DEFAULT_SET_CONTROLLER)),
            ] },
        );
        for (const v of variables) {
            blocks.push({
                kind: 'form',
                fields: [
                    f(`on.${v.name}`, `v.${v.name}（${v.group}，${v.hint}）`, flag(form, `on.${v.name}`, false) ? '1' : '0', 'check'),
                    f(`val.${v.name}`, '', str(form, `val.${v.name}`, String(v.default)), 'num'),
                ],
            });
        }
        blocks.push(
            { kind: 'actions', items: [
                { key: 'trRun', label: '应用变换', primary: true },
                { key: 'trInsert', label: '插入命令' },
            ] },
            { kind: 'text', title: '生成的命令', value: transform, mono: true },
            { kind: 'section', title: '读回命令' },
            { kind: 'form', fields: [f('pasted', '粘贴一条 playanimation', str(form, 'pasted'))] },
            { kind: 'actions', items: [{ key: 'trRead', label: '读进上面的表单' }] },
        );
        return { view: { id: 'fmbe', title: 'FMBE', blocks } };
    },
};

export function fmbeAction(form: Form, action: string, data?: Record<string, unknown>): Reply | null {
    const sim = simRef;
    if (!sim) return null;
    const tag = str(form, 'tag', DEFAULT_TAG);
    const version = versionOf(form);
    const chainName = str(form, 'chain', 'fmbe_render');
    let insert: string | undefined;
    const patch: Record<string, string> = {};
    if (action === 'preqInsert') insert = attempt(() => prerequisiteScript(tag, chainName, 100, version)) ?? undefined;
    else if (action === 'preqRun') attempt(() => runAll(prerequisiteCommands(tag, version)));
    else if (action === 'customInsert') insert = attempt(() => commandsScript(parseCustomPrerequisite(str(form, 'custom')), chainName)) ?? undefined;
    else if (action === 'customRun') attempt(() => runAll(parseCustomPrerequisite(str(form, 'custom'))));
    else if (action === 'foxInsert') insert = attempt(() => foxScript(specOf(form))) ?? undefined;
    else if (action === 'foxRun') attempt(() => runAll(foxSetupCommands({ ...specOf(form), mode: 'commands' })));
    else if (action === 'fillRun') attempt(() => runAll([fillItemCommand(str(form, 'fill.sel', selectorFor(tag)), str(form, 'fill.item', 'minecraft:gold_block'))]));
    else if (action === 'fillInsert') {
        const text = attempt(() => `/${fillItemCommand(str(form, 'fill.sel', selectorFor(tag)), str(form, 'fill.item', 'minecraft:gold_block'))}`);
        if (text) insert = text;
    } else if (action === 'fillAll') patch['fill.sel'] = selectorFor(tag);
    else if (action === 'trRun' || action === 'trInsert') {
        const variables = variablesFor(version);
        const values: Record<string, number> = {};
        for (const v of variables) {
            if (!flag(form, `on.${v.name}`, false)) continue;
            const n = num(form, `val.${v.name}`, v.default);
            if (Number.isFinite(n)) values[v.name] = n;
        }
        const text = attempt(() => transformCommand({
            selector: str(form, 'tr.selector', selectorFor(tag)),
            values,
            animation: str(form, 'tr.anim', DEFAULT_SET_ANIMATION),
            controller: str(form, 'tr.ctrl', DEFAULT_SET_CONTROLLER),
        }));
        if (text) {
            if (action === 'trRun') attempt(() => runAll([text]));
            else insert = `/${text}`;
        }
    } else if (action === 'trRead') {
        const read = readTransform(str(form, 'pasted'));
        if (!read) {
            tone = 'bad';
            message = '这条命令不是合法的 playanimation，或者表达式里不是常数';
        } else {
            patch['tr.selector'] = read.selector;
            patch['tr.anim'] = read.animation;
            if (read.controller) patch['tr.ctrl'] = read.controller;
            for (const [k, v] of Object.entries(read.values)) {
                patch[`val.${k}`] = String(v);
                patch[`on.${k}`] = '1';
            }
            tone = 'ok';
            message = `读进 ${Object.keys(read.values).length} 个赋值`;
        }
    } else if (action === 'molangRun') {
        const expr = str(form, 'molang.expr', 'v.xrot=35;');
        const target = sim.world.entities.find((e) => String(e.id) === str(form, 'molang.target')) ?? sim.world.entities.find((e) => e.type === 'minecraft:fox') ?? null;
        if (!target) {
            tone = 'bad';
            message = '世界里没有实体';
        } else {
            try {
                const before = { ...target.molang };
                const r = evaluate(parseMolang(expr), {
                    vars: target.molang,
                    temp: sim.world.molangTemp,
                    query: (n, a) => (n === 'life_time' ? (sim.tick - target.born) / 20 : n === 'position' ? target.pos[Math.trunc(a[0]) % 3] : n === 'is_alive' ? 1 : 0),
                });
                const changed = Object.keys(target.molang).filter((k) => target.molang[k] !== before[k]);
                tone = 'ok';
                message = `值 ${fmtValue(r.value)}${r.returned ? '（returned）' : ''}；改了 ${changed.length} 个变量${changed.length ? `：${changed.map((k) => `${k}=${fmtValue(target.molang[k])}`).join(', ')}` : ''}`;
            } catch (e) {
                tone = 'bad';
                message = e instanceof MolangError ? `第 ${e.index + 1} 列：${e.message}` : (e as Error).message;
            }
        }
    } else {
        return null;
    }
    const reply = fmbePanel.view({ ...form, ...patch });
    return { ...reply, ...(insert ? { insert } : {}), ...(Object.keys(patch).length ? { formPatch: patch } : {}) };
}
