import type { Form, Panel, PanelData, Reply } from './types.ts';
import { nxTreeInsert, nxTreePanel } from './nxtree.ts';
import { bindSim, profilePanel, runTestAction, scoreboardPanel, simRef, testsPanel } from './sim.ts';
import { structuresAction, structuresPanel } from './structures.ts';
import { particlesAction, particlesPanel } from './particles.ts';
import { chainsAction, chainsPanel } from './chains.ts';
import { fmbeAction, fmbePanel } from './fmbe.ts';
import { sdbeAction, sdbePanel } from './sdbe.ts';
import { aiAction, aiPanel } from './ai.ts';

/** 导入器需要的 Node 子进程和设备密钥在 APK 里都不存在，面板保留但只说明原因。 */
const importerPanel: Panel = {
    id: 'importer',
    title: '导入器',
    view(): Reply {
        return {
            view: {
                id: 'importer',
                title: '导入器',
                blocks: [
                    { kind: 'note', tone: 'warn', text: '这个运行环境里没有导入器' },
                    {
                        kind: 'note',
                        tone: 'muted',
                        text:
                            '导入器不是纯界面：它靠打包进来的 Node 子进程（dist-importer/cli.js）登录网易、解析结构、逐块写入，' +
                            '还要读本机的设备密钥来加密登录态。安卓 APK 里没有这两样，所以整块功能没有随包发布。' +
                            '需要导入结构请用 Windows 版，或者用「结构」面板导入 .mcstructure / .bdx 文件。',
                    },
                ],
            },
        };
    },
};

export const panels: Panel[] = [
    aiPanel,
    chainsPanel,
    particlesPanel,
    nxTreePanel,
    fmbePanel,
    sdbePanel,
    scoreboardPanel,
    structuresPanel,
    testsPanel,
    profilePanel,
    importerPanel,
];

const byId = new Map(panels.map((p) => [p.id, p]));

export function panelList(): { id: string; title: string }[] {
    return panels.map((p) => ({ id: p.id, title: p.title }));
}

export function panelView(id: string, form: Form, data?: PanelData): Reply {
    const p = byId.get(id);
    if (!p) return { view: { id, title: id, blocks: [{ kind: 'note', tone: 'bad', text: `未知面板 ${id}` }] } };
    return p.view(form, data);
}

export function panelAct(id: string, action: string, form: Form, data?: Record<string, unknown>): Reply {
    const p = byId.get(id);
    if (!p) return panelView(id, form);
    if (id === 'ai') return aiAction(form, action, data);
    if (id === 'nxtree') {
        if (action === 'insertCmd') {
            const text = nxTreeInsert(form, 'cmd');
            return text ? { view: p.view(form).view, insert: text } : p.view(form);
        }
        if (action === 'insertEnt') {
            const text = nxTreeInsert(form, 'ent');
            return text ? { view: p.view(form).view, insert: text } : p.view(form);
        }
        return p.view(form);
    }
    if (id === 'tests') {
        if (action === 'all') {
            const patch: Record<string, string> = {};
            for (const t of simProgramTests()) patch[`chk.${t}`] = '1';
            return { ...p.view({ ...form, ...patch }), formPatch: patch };
        }
        if (action === 'invert') {
            const patch: Record<string, string> = {};
            for (const t of simProgramTests()) patch[`chk.${t}`] = form[`chk.${t}`] === '0' ? '1' : '0';
            return { ...p.view({ ...form, ...patch }), formPatch: patch };
        }
        const toast = runTestAction(form, action);
        return { ...p.view(form), ...(toast ? { toast } : {}) };
    }
    if (id === 'profile') {
        if (action === 'resetProfile') {
            simResetProfile();
            return { ...p.view(form), toast: '统计已清零' };
        }
        return p.view(form);
    }
    if (id === 'structures') {
        const input = data as { name?: string; base64?: string } | undefined;
        return structuresAction(form, action, input) ?? p.view(form);
    }
    if (id === 'particles') {
        return particlesAction(form, action, data as { dx?: number; dy?: number; zoom?: number; x?: number; y?: number }) ?? p.view(form);
    }
    if (id === 'chains') {
        return chainsAction(form, action, data as { dx?: number; dy?: number; zoom?: number; x?: number; y?: number }) ?? p.view(form);
    }
    if (id === 'fmbe') return fmbeAction(form, action, data) ?? p.view(form);
    if (id === 'sdbe') return sdbeAction(form, action) ?? p.view(form);
    return p.view(form);
}

/* ------------------------------------------------------------------ 宿主钩子 */

/** 引擎每次 load/reset 之后把当前仿真与「新建一份干净仿真」的工厂交给面板。 */
export function bindPanelContext(sim: Parameters<typeof bindSim>[0], make: Parameters<typeof bindSim>[1]): void {
    bindSim(sim, make);
}

function simProgramTests(): string[] {
    return simRef?.program.tests.map((t) => t.name) ?? [];
}

function simResetProfile(): void {
    simRef?.resetProfile();
}

export { bindSim };
