import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import legacy from '@vitejs/plugin-legacy';

/**
 * WebView build.
 *
 * Two things differ from the Electron build:
 * - every URL is relative (`base: './'`) because the page is served from
 *   https://appassets.androidplatform.net/assets/www/;
 * - `@vitejs/plugin-legacy` emits a `nomodule` bundle for WebViews that predate ES modules
 *   (Android 7/8/9 shipped Chrome 51-66 and only update through the Play Store). Without it
 *   those WebViews ignore the module script and show a blank page.
 *
 * The CSP allows the inline snippet plugin-legacy needs to boot the SystemJS bundle.
 */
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
            return html.replace(
                /<script type="module">import'data:text\/javascript,[\s\S]*?window\.__vite_is_modern_browser=true<\/script>/,
                '<script type="module">window.__vite_is_modern_browser=true</script>',
            );
        },
    },
    generateBundle(_options, bundle) {
        for (const chunk of Object.values(bundle)) {
            if (chunk.type !== 'chunk' || !chunk.code.includes('__vite_legacy_guard')) continue;
            chunk.code = chunk.code
                .replace(/import\s*'data:text\/javascript,[^']*'/g, 'void 0')
                .replace(/import\("data:text\/javascript,[^"]*"\)/g, 'Promise.resolve()');
        }
    },
};

export default defineConfig({
    base: './',
    plugins: [
        react(),
        csp,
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
