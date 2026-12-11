/* 在没有任何 DOM 的 VM 里跑引擎包，模拟 QuickJS 的调用方式：MCSimHandle(method, json) -> json 字符串。 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const code = readFileSync('dist-engine/engine.js', 'utf8');
const sandbox = { console };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(code, sandbox);

const call = (method, args = {}) => {
    const raw = sandbox.MCSimHandle(method, JSON.stringify(args));
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
};

const script = readFileSync('examples/demo-android.mcsim', 'utf8');

const load = call('load', { text: script });
console.log('load.ok =', load.ok);
console.log('chains =', load.chains.map((c) => `${c.name}(${c.blocks})`).join(', '));
console.log('diagnostics =', load.diagnostics.length);
console.log('entities =', load.world.entities.map((e) => `${e.type}#${e.id}${e.tags.length ? '[' + e.tags.join(',') + ']' : ''}`).join(', '));
console.log('blocks =', load.world.blocks.length, 'tick =', load.world.tick);

const ran = call('runOnce', { chain: 'hello' });
console.log('runOnce.ran =', JSON.stringify(ran.ran));
const after = call('advance', { ticks: 3 });
console.log('tick after advance =', after.tick, 'events =', after.events.map((e) => e.text).slice(0, 4));
console.log('tags =', after.world.entities.map((e) => e.tags.join(',')).join(' | '));
console.log('scores =', JSON.stringify(after.world.scores));

const single = call('step');
console.log('step =', JSON.stringify(single.step));

const cmd = call('command', { text: '/say hello from the console' });
console.log('command.ok =', cmd.ok, 'message =', cmd.message);

const ex = call('export', { kind: 'manifest' });
console.log('export files =', ex.files.map((f) => f.name + ':' + f.content.split('\n').length + '行'));

const prof = call('profile');
console.log('profile lines =', prof.lines.length);

const out = call('outline');
console.log('outline =', out.chains.map((c) => `${c.name}:${c.blocks.length}`).join(', '));

const bad = call('load', { text: 'chain x at (0,0,0):\n    /not_a_command foo' });
console.log('bad script ok =', bad.ok, 'diag =', bad.diagnostics.map((d) => `L${d.line} ${d.message}`).slice(0, 3));

const missing = call('advance');
console.log('after bad load advance =', JSON.stringify(missing).slice(0, 80));
