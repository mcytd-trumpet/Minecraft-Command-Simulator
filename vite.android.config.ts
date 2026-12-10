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
    ],
    build: {
        outDir: 'dist-android',
        emptyOutDir: true,
        target: 'es2015',
        cssTarget: 'chrome49',
        assetsInlineLimit: 0,
    },
});
