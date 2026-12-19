import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import legacy from '@vitejs/plugin-legacy';

/**
 * WebView build for the Android shell (`app/`).
 *
 * Differences from the Electron build:
 * - every URL is relative (`base: './'`) because the page is served from
 *   https://appassets.androidplatform.net/assets/www/;
 * - `@vitejs/plugin-legacy` emits a `nomodule` bundle for WebViews that predate ES modules
 *   (Android 7/8/9 shipped Chrome 51-66 and only update through the Play Store);
 * - an ES5 shim for DOM APIs Chrome 51-97 lack is injected before every bundle
 *   (see scripts/android-polyfill.js).
 *
 * The CSP allows the inline snippets plugin-legacy needs to boot the SystemJS bundle.
 */

/**
 * Chrome 51-66 have no BigInt: `123n` is a *syntax error*, so one literal would stop the
 * whole legacy bundle from parsing and leave a white page. The NBT helpers only need 64-bit
 * integers for structure files, and every value they see fits in a double, so for the Android
 * build they are rewritten to plain numbers with two 32-bit writes/reads
 * (the same approach the 0.7.0 shell used for QuickJS, which also lacks BigInt).
 */
const bigintFreeNbt: Plugin = {
    name: 'android-bigint-free-nbt',
    apply: 'build',
    enforce: 'pre',
    transform(code, id) {
        if (!id.includes('/src/nbt/')) return null;
        let out = code;
        const swap = (from: string | RegExp, to: string) => {
            const next = out.replace(from, to);
            if (next === out) throw new Error(`android-bigint-free-nbt: did not match in ${id}: ${String(from)}`);
            out = next;
        };
        if (id.endsWith('/src/nbt/nbt.ts')) {
            swap("| { t: 'long'; v: bigint }", "| { t: 'long'; v: number }");
            swap("| { t: 'longs'; v: bigint[] }", "| { t: 'longs'; v: number[] }");
            swap(
                'export const long = (v: bigint | number): Nbt => ({ t: \'long\', v: BigInt(v) });',
                '/** 小端写一个有符号 64 位整数，不用 BigInt / setBigInt64（Chrome 67 之前没有）。 */\n'
                + 'export function writeInt64(view: DataView, at: number, value: number): void {\n'
                + '  const hi = Math.floor(value / 0x100000000);\n'
                + '  view.setInt32(at, hi, true);\n'
                + '  view.setUint32(at + 4, value - hi * 0x100000000, true);\n'
                + '}\n'
                + 'export const long = (v: number): Nbt => ({ t: \'long\', v });',
            );
            swap("case 'long': return this.view(8, (v) => v.setBigInt64(0, n.v, true));", "case 'long': return this.view(8, (v) => writeInt64(v, 0, n.v));");
            swap('for (const i of n.v) this.view(8, (v) => v.setBigInt64(0, i, true));', 'for (const i of n.v) this.view(8, (v) => writeInt64(v, 0, i));');
            swap(
                '    const v = this.view.getBigInt64(this.at, true);\n    this.at += 8;\n    return v;',
                '    const hi = this.view.getInt32(this.at, true);\n'
                + '    const lo = this.view.getUint32(this.at + 4, true);\n'
                + '    this.at += 8;\n'
                + '    return hi * 0x100000000 + lo;',
            );
        } else if (id.endsWith('/src/nbt/mcstructure.ts')) {
            swap('long(-4294967296n + BigInt(uid))', 'long(-4294967296 + uid)');
        } else if (id.endsWith('/src/nbt/snbt.ts')) {
            swap("case 'l': return { t: 'long', v: BigInt(m[1]) };", "case 'l': return { t: 'long', v: Number(m[1]) };");
            swap('const items: bigint[] = [];', 'const items: number[] = [];');
            swap("items.push(BigInt(m[0].replace(/[bBlL]$/, '')));", 'items.push(Number(m[0].replace(/[bBlL]$/, \'\')));');
        }
        return { code: out, map: null };
    },
};


/**
 * Regex lookbehind is ES2018 (Chrome 62+). Babel does not rewrite regex literals, and a
 * single `(?<=` makes the whole legacy bundle a syntax error on the Chrome 51-61 WebViews
 * the nomodule build exists for. Rewrite the two call sites in plain ES5-compatible terms.
 */
const noLookbehind: Plugin = {
    name: 'android-no-lookbehind',
    apply: 'build',
    enforce: 'pre',
    transform(code, id) {
        if (id.endsWith('/src/language/format.ts')) {
            const next = code.replace(
                '.split(/(?<=;)/)',
                ".replace(/;/g, ';\\u0001').split('\\u0001')",
            );
            if (next === code) throw new Error('android-no-lookbehind: format.ts changed');
            return { code: next, map: null };
        }
        if (id.endsWith('/src/plugins/importer/redact.ts')) {
            const pairs: [string, string][] = [
                [
                    '.replace(/(?<![\\w/+-])[A-Za-z0-9+/_-]{32,}={0,2}(?![\\w/+-])/g, HIDDEN)',
                    ".replace(/(^|[^\\w/+-])([A-Za-z0-9+/_-]{32,}={0,2})(?![\\w/+-])/g, '$1' + HIDDEN)",
                ],
                [
                    '.replace(/(?<!\\d)1[3-9]\\d{9}(?!\\d)/g, HIDDEN)',
                    ".replace(/(^|[^\\d])(1[3-9]\\d{9})(?!\\d)/g, '$1' + HIDDEN)",
                ],
                [
                    '.replace(/(?<!\\d)\\d{15,20}(?!\\d)/g, HIDDEN)',
                    ".replace(/(^|[^\\d])(\\d{15,20})(?!\\d)/g, '$1' + HIDDEN)",
                ],
                [
                    '.replace(/(?<![\\d.])\\d{1,3}(?:\\.\\d{1,3}){3}(?::\\d+)?(?![\\d.])/g, HIDDEN)',
                    ".replace(/(^|[^\\d.])(\\d{1,3}(?:\\.\\d{1,3}){3}(?::\\d+)?)(?![\\d.])/g, '$1' + HIDDEN)",
                ],
            ];
            let next = code;
            for (const [from, to] of pairs) {
                if (!next.includes(from)) throw new Error('android-no-lookbehind: redact.ts changed: ' + from);
                next = next.replace(from, to);
            }
            return { code: next, map: null };
        }
        return null;
    },
};

const CSP = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' data:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
].join('; ');

const csp: Plugin = {
    name: 'android-content-security-policy',
    apply: 'build',
    transformIndexHtml: (html) => html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
};


/** Only Chrome 80+ parses the modern chunk (optional chaining / nullish coalescing). Older
 *  module-capable WebViews (Chrome 61-79) need plugin-legacy's fallback loader, which looks at
 *  this flag; the official probe relied on `import.meta.resolve`, which is why it was wrong
 *  both ways for Android 10/11 (Chrome 80-104) and Chrome 61-79. */
const MODERN_CHECK = "(function(){var m=/Chrome\\/(\\d+)/.exec(navigator.userAgent);if(m&&+m[1]>=80)window.__vite_is_modern_browser=true})()";

/** Runs before module scripts on any WebView (ES5, inline). */
const oldWebViewShims: Plugin = {
    name: 'android-old-webview-shims',
    apply: 'build',
    transformIndexHtml: {
        order: 'pre',
        handler() {
            const source = readFileSync(fileURLToPath(new URL('./scripts/android-polyfill.js', import.meta.url)), 'utf8');
            return [{ tag: 'script', children: source, injectTo: 'head-prepend' }];
        },
    },
};

/**
 * Drop plugin-legacy's "am I really a modern browser?" probe from the modern chunks.
 *
 * The probe is injected at the top of every modern chunk as a static import of a `data:`
 * module that throws when `import.meta.resolve` is missing. That is true for Chrome 80-104
 * (Android 10/11 system WebView, and every ROM that never updated past it), so the module
 * chunk dies before the first line of app code and the page stays white — while the very
 * same WebView happily runs the ES2015 chunk. Chrome < 61 still ignores module scripts
 * entirely and takes the `nomodule` bundle, so the probe buys nothing here.
 */
const stripLegacyGuard: Plugin = {
    name: 'android-strip-legacy-guard',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml: {
        order: 'post',
        handler(html) {
            return html
                .replace(
                    /<script type="module">import'data:text\/javascript,[\s\S]*?window\.__vite_is_modern_browser=true<\/script>/,
                    `<script type="module">${MODERN_CHECK}</script>`,
                )
                .replace(
                    /<script type="module">window\.__vite_is_modern_browser=true<\/script>/,
                    `<script type="module">${MODERN_CHECK}</script>`,
                );
        },
    },
    generateBundle(_options, bundle) {
        for (const chunk of Object.values(bundle)) {
            if (chunk.type !== 'chunk' || !chunk.code.includes('__vite_legacy_guard')) continue;
            chunk.code = chunk.code
                .replace(/import\s*'data:text\/javascript,[^']*'/g, 'void 0')
                .replace(/import\("data:text\/javascript,[^"]*"\)/g, 'Promise.resolve()')
                // The unused guard function itself still carries `async function*`, which is a
                // parse error before Chrome 63. Nothing calls it once the probe is gone.
                .replace(/export function __vite_legacy_guard\(\)\{[\s\S]*?\.next\(\)\}/g, '')
                .replace(/(?<![A-Za-z0-9_$])function __vite_legacy_guard\(\)\{[\s\S]*?\.next\(\)\}/g, '');
        }
    },
};

export default defineConfig({
    base: './',
    plugins: [
        react(),
        csp,
        oldWebViewShims,
        bigintFreeNbt,
        noLookbehind,
        legacy({
            // Chrome 51 is the WebView that shipped with Android 7.0. Such a WebView only ever
            // changes through Play Store / ROM updates, so on Chinese ROMs it can still be the
            // engine in use. Everything newer takes the modern bundle anyway.
            targets: ['Chrome >= 51'],
            modernPolyfills: true,
            renderLegacyChunks: true,
        }),
        stripLegacyGuard,
    ],
    build: {
        outDir: 'dist-android',
        emptyOutDir: true,
        target: 'es2015',
        cssTarget: 'chrome49',
        assetsInlineLimit: 0,
    },
});
