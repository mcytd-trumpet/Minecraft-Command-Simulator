import fs from 'node:fs';
import vm from 'node:vm';

const code = fs.readFileSync('dist-engine/engine.js', 'utf8');
const sb = { console };
sb.globalThis = sb;
vm.createContext(sb);
vm.runInContext(code, sb);

const script = fs.readFileSync('examples/demo-android.mcsim', 'utf8');
const call = (m, a = {}) => {
  const raw = sb.MCSimHandle(m, JSON.stringify(a));
  const o = JSON.parse(raw);
  if (o && o.error && !o.view) throw new Error(`${m}: ${o.error}`);
  return o;
};

call('load', { text: script });
console.log('panels:', call('panels').panels.map((p) => p.id).join(', '));

const ids = call('panels').panels.map((p) => p.id);
for (const id of ids) {
  const r = call('panel', { id, action: '', form: {} });
  const kinds = (r.view.blocks || []).map((b) => b.kind);
  console.log(`${id}: ${r.view.blocks.length} blocks [${[...new Set(kinds)].join(' ')}]`);
  const bad = (r.view.blocks || []).find((b) => b.kind === 'note' && b.tone === 'bad');
  if (bad) console.log('   !', bad.text.slice(0, 120));
}

// 交互
const nx = call('panel', { id: 'nxtree', action: 'insertCmd', form: {} });
console.log('nxtree insert:', (nx.insert || '').slice(0, 60).replace(/\n/g, ' / '));

const t = call('panel', { id: 'tests', action: 'runAll', form: {} });
console.log('tests runAll toast:', t.toast, '| notes:', (t.view.blocks || []).filter((b) => b.kind === 'note').map((b) => b.text).join(' | ').slice(0, 100));

const ch = call('panel', { id: 'chains', action: 'orbit', form: {}, data: { dx: 20, dy: 5 } });
console.log('chains orbit ->', ch.formPatch, 'scene polys:', (ch.view.blocks.find((b) => b.kind === 'scene') || {}).polys?.length ?? 0);

const pa = call('panel', { id: 'particles', action: 'orbit', form: {}, data: { dx: 10 } });
console.log('particles orbit ->', pa.formPatch, 'dots:', (pa.view.blocks.find((b) => b.kind === 'scene') || {}).dots?.length ?? 0);

const st = call('panel', { id: 'structures', action: 'scene', form: {} });
console.log('structures scene save:', st.save ? `${st.save.name} ${Math.round(st.save.base64.length / 1024)} KB` : '(none)');

const fm = call('panel', { id: 'fmbe', action: 'preqInsert', form: {} });
console.log('fmbe insert:', (fm.insert || '').slice(0, 50).replace(/\n/g, ' / '));

const sd = call('panel', { id: 'sdbe', action: 'standInsert', form: {} });
console.log('sdbe insert:', (sd.insert || '').slice(0, 50).replace(/\n/g, ' / '));

const tr = call('panel', { id: 'fmbe', action: 'trRead', form: { pasted: 'playanimation @e[tag=wiki:fmbe] animation.player.attack.positions none 0 "v.xrot=35;v.scale=1.5;" wiki:setvariable' } });
console.log('trRead patch:', Object.keys(tr.formPatch || {}).length, 'keys');

/* AI 助手：设置 -> 发请求（只看请求体，不发出去） -> 流式增量 -> 完成 -> 代码块插入 */
call('panel', { id: 'ai', action: 'reset', form: {} });
const aiOpen = call('panel', { id: 'ai', action: '', form: { showSettings: '1' }, data: { script, diagnostics: [{ line: 3, message: '示例诊断' }], store: '{"enabled":true,"baseUrl":"http://127.0.0.1:9/v1","model":"m","key":"k","includeScript":true,"backend":"api"}' } });
const aiFields = (aiOpen.view.blocks.find((b) => b.kind === 'form')?.fields || []).map((f) => `${f.key}=${f.value}`);
console.log('ai open:', aiOpen.view.blocks.length, 'blocks, fields:', aiFields.join(' '));
const aiSend = call('panel', { id: 'ai', action: 'send', form: { enabled: '1', backend: 'api', baseUrl: 'http://127.0.0.1:9/v1', model: 'm', key: 'k', includeScript: '1', input: '这条链会跑吗' }, data: { script } });
const reqBody = JSON.parse(aiSend.request.body);
console.log('ai send:', aiSend.request.url, '| stream:', aiSend.request.stream, '| msgs:', reqBody.messages.length, '| system', reqBody.messages[0].content.length, 'chars | auth:', aiSend.request.headers.Authorization);
const sid = aiSend.request.id;
for (const chunk of ['这条链', '会跑。', '\n\n```\nchain a(pos=(0, 64, 0)):\n    /say hi\n```']) {
  call('panel', { id: 'ai', action: 'delta', form: {}, data: { id: sid, text: chunk } });
}
const done = call('panel', { id: 'ai', action: 'done', form: {}, data: { id: sid, text: '这条链会跑。\n\n```\nchain a(pos=(0, 64, 0)):\n    /say hi\n```' } });
// 按钮的 key 从视图里读，不手写：编号对不上正是要冒烟抓的那种错。
const insertKey = done.view.blocks.filter((b) => b.kind === 'actions').flatMap((b) => b.items).find((a) => a.label === '插入脚本末尾')?.key;
const aiInsert = call('panel', { id: 'ai', action: insertKey, form: {} });
console.log('ai done -> blocks:', done.view.blocks.length, '| key:', insertKey, '| insert:', (aiInsert.insert || '').replace(/\n/g, ' / '));
const aiFail = call('panel', { id: 'ai', action: 'fail', form: {}, data: { id: 'chat-99', text: 'HTTP 401：密钥无效' } });
console.log('ai fail note:', aiFail.view.blocks.filter((b) => b.kind === 'note' && b.tone === 'bad').map((b) => b.text).join(' | '));
const aiSave = call('panel', { id: 'ai', action: 'chatSave', form: { chatName: 'x' } });
console.log('ai save:', aiSave.save.name, Math.round(aiSave.save.base64.length / 1024), 'KB');
