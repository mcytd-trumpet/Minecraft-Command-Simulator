/** QuickJS 没有 atob/btoa，结构化导入导出都得自己编解码。 */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function toBase64(bytes: Uint8Array): string {
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
        const a = bytes[i];
        const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
        const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
        out += ALPHABET[a >> 2];
        out += ALPHABET[((a & 3) << 4) | (b >> 4)];
        out += i + 1 < bytes.length ? ALPHABET[((b & 15) << 2) | (c >> 6)] : '=';
        out += i + 2 < bytes.length ? ALPHABET[c & 63] : '=';
    }
    return out;
}

export function fromBase64(text: string): Uint8Array {
    const clean = text.replace(/[^A-Za-z0-9+/]/g, '');
    const len = Math.floor((clean.length * 3) / 4);
    const out = new Uint8Array(len);
    let at = 0;
    for (let i = 0; i < clean.length; i += 4) {
        const n = [0, 1, 2, 3].map((k) => ALPHABET.indexOf(clean[i + k] ?? 'A'));
        const v = (n[0] << 18) | (n[1] << 12) | (n[2] << 6) | n[3];
        if (at < len) out[at++] = (v >> 16) & 255;
        if (at < len) out[at++] = (v >> 8) & 255;
        if (at < len) out[at++] = v & 255;
    }
    return out;
}
