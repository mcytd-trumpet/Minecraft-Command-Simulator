/**
 * 原生面板的通用描述格式。
 *
 * 面板的逻辑（表单校验、命令生成、统计、投影）全在引擎侧完成，Kotlin 只负责把这些
 * block 画出来。一份描述既能给 Compose 用，也能直接打印出来调试，不需要为每个面板
 * 写两遍逻辑。
 */

export type Tone = 'ok' | 'warn' | 'bad' | 'muted';

export interface Field {
    key: string;
    label: string;
    kind: 'text' | 'num' | 'check' | 'select' | 'secret';
    value: string;
    options?: { value: string; label: string }[];
    hint?: string;
    /** 多行输入框的行数；不填就是单行。 */
    rows?: number;
    /** 长内容（URL、路径）给个宽一点的框。 */
    wide?: boolean;
    /** 同一组的字段排在一行（三元坐标），组名相同即同组。 */
    group?: string;
}

export interface Action {
    key: string;
    label: string;
    primary?: boolean;
    /** 已经处于打开/激活状态，按钮高亮。 */
    active?: boolean;
    enabled?: boolean;
}

export interface ListItem {
    key: string;
    title: string;
    subtitle?: string;
    mark?: 'ok' | 'bad' | 'idle';
    lines?: string[];
    action?: string;
}

export interface Poly {
    /** 归一化坐标（0..1），y 轴向下。 */
    pts: number[][];
    fill: string;
    stroke?: string;
    depth: number;
}

export interface Dot {
    x: number;
    y: number;
    r: number;
    color: string;
    depth?: number;
}

export interface Seg {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    color: string;
    width?: number;
}

export interface Label {
    x: number;
    y: number;
    text: string;
    color?: string;
}

export type Block =
    | { kind: 'section'; title: string }
    | { kind: 'form'; fields: Field[] }
    | { kind: 'actions'; items: Action[] }
    | { kind: 'note'; tone: Tone; text: string }
    /** `mono` 用等宽字体（命令、代码），`wrap` 允许软换行（对话正文）；两者都不填就是等宽不换行。 */
    | { kind: 'text'; title?: string; value: string; mono?: boolean; wrap?: boolean }
    | { kind: 'table'; head: string[]; rows: string[][]; widths?: number[]; tap?: string }
    | { kind: 'list'; items: ListItem[] }
    | { kind: 'plot'; title?: string; points: number[][]; xLabel?: string; yLabel?: string }
    | { kind: 'scene'; title?: string; aspect?: number; polys?: Poly[]; dots?: Dot[]; segs?: Seg[]; labels?: Label[] };

export interface View {
    id: string;
    title: string;
    blocks: Block[];
    /** 钉在面板底部、不随内容滚动的一块（对话框的输入区就在这里）。 */
    fixed?: Block[];
}

/**
 * 一次由 Kotlin 代发的 HTTP 请求。
 *
 * 面板不碰网络，只把「怎么发」描述出来：请求体在这里拼好（系统提示词、历史消息全在引擎侧），
 * Kotlin 用 HttpURLConnection 发出去，再把每个数据片用 `delta` / `done` / `fail` 动作喂回来。
 * 这样两套界面共用同一份提示词与请求格式，安卓侧不许有自己的拼装逻辑。
 */
export interface HttpCall {
    /** 事件回传时带上，用来区分并发的请求。 */
    id: string;
    url: string;
    headers: Record<string, string>;
    body: string;
    /** true = 按 SSE 逐行读（OpenAI 兼容接口的 stream:true），false = 整包读完再交回。 */
    stream: boolean;
}

export interface Reply {
    view: View;
    /** 要合并回表单的值（拖拽、拾取、下拉联动）。 */
    formPatch?: Record<string, string>;
    /** 一次性的编辑器插入文本。 */
    insert?: string;
    /** 请求 Kotlin 侧保存文件。 */
    save?: { name: string; base64: string };
    /** 请求 Kotlin 侧打开文件；值是文件种类，跟着回传动作 [openAction] 一起用。 */
    open?: string;
    /** 选完文件后回传给哪个动作，data 里带 name / base64。 */
    openAction?: string;
    /** 要 Kotlin 代发的网络请求。 */
    request?: HttpCall;
    /** 取消这个 id 的进行中请求。 */
    cancel?: string;
    /** 让 Kotlin 把这个面板的状态存下来（重开面板时原样送回来）。 */
    store?: string;
    /** 写系统剪贴板。 */
    clipboard?: string;
    jump?: number;
    toast?: string;
}

export type Form = Record<string, string>;

/** Kotlin 随视图请求一起送进来的宿主数据（脚本全文、诊断、上次存下的面板状态）。 */
export type PanelData = Record<string, unknown>;

export interface Panel {
    id: string;
    title: string;
    view(form: Form, data?: PanelData): Reply;
}

export const f = (key: string, label: string, value: string, kind: Field['kind'] = 'text', extra: Partial<Field> = {}): Field => ({
    key,
    label,
    kind,
    value,
    ...extra,
});

export const num = (form: Form, key: string, fallback: number): number => {
    const raw = (form[key] ?? '').trim();
    if (raw === '') return fallback;
    const v = Number(raw);
    return Number.isFinite(v) ? v : NaN;
};

export const str = (form: Form, key: string, fallback = ''): string => form[key] ?? fallback;

export const flag = (form: Form, key: string, fallback = false): boolean => {
    const v = form[key];
    return v === undefined ? fallback : v === '1' || v === 'true';
};

export const hex = (c: number[]): string => `#${c.map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('')}`;

/** 表单里的三元组；缺省或非法的格子退到 fallback，仍非法则返回 null。 */
export const triple = (form: Form, prefix: string, fallback?: [number, number, number]): [number, number, number] | null => {
    const out = ['x', 'y', 'z'].map((a, i) => num(form, `${prefix}.${a}`, fallback ? fallback[i] : NaN));
    return out.every((v) => Number.isFinite(v)) ? (out as [number, number, number]) : null;
};

export const tripleFields = (form: Form, prefix: string, label: string, fallback: [number, number, number]): Field[] =>
    (['x', 'y', 'z'] as const).map((a, i) =>
        f(`${prefix}.${a}`, i === 0 ? label : '', form[`${prefix}.${a}`] ?? String(fallback[i]), 'num', { group: prefix }));
