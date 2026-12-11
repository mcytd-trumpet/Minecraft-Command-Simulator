import {
    SDBE_SET_ANIMATION,
    SDBE_SET_CONTROLLER,
    SDBE_TAG,
    SDBE_VARIABLES,
    prerequisiteCommands,
    prerequisiteScript,
    selectorFor,
    standScript,
    standSetupCommands,
    transformCommand,
    type StandSpec,
} from '../../plugins/sdbe/core.ts';
import { f, flag, num, str, triple, tripleFields, type Form, type Panel, type Reply } from './types.ts';
import { simRef } from './sim.ts';

let message = '';
let tone: 'ok' | 'warn' | 'bad' | 'muted' = 'muted';

const specOf = (form: Form): StandSpec => ({
    name: str(form, 'stand.name', 'sdbe1'),
    tag: str(form, 'tag', SDBE_TAG),
    handle: str(form, 'stand.handle', 'sdbe1'),
    main: str(form, 'stand.main', 'minecraft:gold_block'),
    off: str(form, 'stand.off', 'minecraft:diamond_block'),
    mode: str(form, 'stand.mode', 'scene') === 'commands' ? 'commands' : 'scene',
    position: triple(form, 'stand.pos', [0.5, 65, 0.5]),
});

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

export const sdbePanel: Panel = {
    id: 'sdbe',
    title: 'SDBE',
    view(form: Form): Reply {
        const sim = simRef;
        if (!sim) return { view: { id: 'sdbe', title: 'SDBE', blocks: [{ kind: 'note', tone: 'bad', text: '还没有加载脚本' }] } };
        const tag = str(form, 'tag', SDBE_TAG);
        const chainName = str(form, 'chain', 'sdbe_render');
        const spec = specOf(form);
        const selector = str(form, 'tr.selector', selectorFor(tag));
        const values: Record<string, number> = {};
        for (const v of SDBE_VARIABLES) {
            if (!flag(form, `on.${v.name}`, false)) continue;
            const n = num(form, `val.${v.name}`, v.default);
            if (Number.isFinite(n)) values[v.name] = n;
        }
        let transform = '';
        try {
            transform = `/${transformCommand({
                selector,
                values,
                animation: SDBE_SET_ANIMATION,
                controller: SDBE_SET_CONTROLLER,
            })}`;
        } catch (e) {
            transform = (e as Error).message;
        }

        const blocks: Reply['view']['blocks'] = [];
        if (message) blocks.push({ kind: 'note', tone, text: message });
        blocks.push(
            { kind: 'section', title: '前置动画链' },
            { kind: 'form', fields: [f('tag', '盔甲架的标签', tag), f('chain', '链名', chainName)] },
            { kind: 'actions', items: [
                { key: 'preqInsert', label: '插入前置链', primary: true },
                { key: 'preqRun', label: '马上跑一次' },
            ] },
            { kind: 'note', tone: 'muted', text: `${prerequisiteCommands(tag).length} 条 playanimation，循环方块执行` },
            { kind: 'section', title: '生成盔甲架' },
            { kind: 'form', fields: [
                f('stand.name', '名字', spec.name),
                ...tripleFields(form, 'stand.pos', '位置', [0.5, 65, 0.5]),
                f('stand.main', '主手', spec.main),
                f('stand.off', '副手', spec.off),
                f('stand.handle', '场景句柄', spec.handle),
                f('stand.mode', '写法', spec.mode, 'select', {
                    options: [
                        { value: 'scene', label: '场景声明（ent/item）' },
                        { value: 'commands', label: '命令链（summon/replaceitem）' },
                    ],
                }),
            ] },
            { kind: 'actions', items: [
                { key: 'standInsert', label: '插入脚本' },
                { key: 'standRun', label: '马上创建' },
            ] },
            { kind: 'section', title: '变量变换' },
            { kind: 'form', fields: [f('tr.selector', '目标', selector)] },
        );
        for (const v of SDBE_VARIABLES) {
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
        );
        return { view: { id: 'sdbe', title: 'SDBE', blocks } };
    },
};

export function sdbeAction(form: Form, action: string): Reply | null {
    const sim = simRef;
    if (!sim) return null;
    const tag = str(form, 'tag', SDBE_TAG);
    const chainName = str(form, 'chain', 'sdbe_render');
    let insert: string | undefined;
    if (action === 'preqInsert') insert = attempt(() => prerequisiteScript(tag, chainName)) ?? undefined;
    else if (action === 'preqRun') attempt(() => runAll(prerequisiteCommands(tag)));
    else if (action === 'standInsert') insert = attempt(() => standScript(specOf(form))) ?? undefined;
    else if (action === 'standRun') attempt(() => runAll(standSetupCommands({ ...specOf(form), mode: 'commands' })));
    else if (action === 'trRun' || action === 'trInsert') {
        const values: Record<string, number> = {};
        for (const v of SDBE_VARIABLES) {
            if (!flag(form, `on.${v.name}`, false)) continue;
            const n = num(form, `val.${v.name}`, v.default);
            if (Number.isFinite(n)) values[v.name] = n;
        }
        const text = attempt(() => transformCommand({
            selector: str(form, 'tr.selector', selectorFor(tag)),
            values,
            animation: SDBE_SET_ANIMATION,
            controller: SDBE_SET_CONTROLLER,
        }));
        if (text) {
            if (action === 'trRun') attempt(() => runAll([text]));
            else insert = `/${text}`;
        }
    } else {
        return null;
    }
    const reply = sdbePanel.view(form);
    return { ...reply, ...(insert ? { insert } : {}) };
}
