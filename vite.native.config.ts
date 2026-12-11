import { defineConfig } from 'vite';

/**
 * Engine bundle for the native shell.
 *
 * IIFE on purpose: QuickJS has no module loader, so the whole engine has to arrive as one
 * script that ends with `globalThis.MCSimHandle` defined. `es2017` keeps the output inside
 * what QuickJS 2021-03 (quickjs-android 0.9.2) parses.
 */
export default defineConfig({
    build: {
        outDir: 'dist-engine',
        emptyOutDir: true,
        target: 'es2017',
        // vite 8 transpiles with oxc; `esbuild` would need a separate install.
        minify: 'oxc',
        lib: {
            entry: 'src/native/engine-api.ts',
            formats: ['iife'],
            name: 'MCSimEngine',
            fileName: () => 'engine.js',
        },
    },
});
