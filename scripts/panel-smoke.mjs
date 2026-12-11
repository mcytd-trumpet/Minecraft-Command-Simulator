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
