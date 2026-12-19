/*
 * ES5 compatibility shims injected into the Android build of index.html before any bundle.
 *
 * The Android shell can run on WebViews as old as Chrome 51 (the WebView that shipped with
 * Android 7.0 and never receives Play Store updates on some ROMs). plugin-legacy handles the
 * syntax and the ECMAScript built-ins, but these DOM / host APIs are outside its reach and
 * are called unconditionally by the UI:
 *
 *   structuredClone   engine clones block/entity data on every simulation step (Chrome 98+)
 *   Element.scrollTo  the log view and the importer call it right after mount (Chrome 61+)
 *   replaceChildren   panels rebuild lists with it (Chrome 86+)
 *   Array/String.at   UI helpers use `.at(-1)` (Chrome 92+)
 *   Object.hasOwn     UI helpers test record keys (Chrome 93+)
 *   String.replaceAll used by the importer text helpers (Chrome 85+)
 *
 * Kept as plain ES5 so it parses and runs before the legacy bundle is fetched.
 */
(function () {
  if (typeof window.structuredClone !== 'function') {
    var clone = function (value, seen) {
      if (value === null || typeof value !== 'object') return value;
      if (value instanceof Date) return new Date(value.getTime());
      if (value instanceof RegExp) return new RegExp(value.source, value.flags);
      if (value instanceof ArrayBuffer) return value.slice(0);
      if (value instanceof DataView) {
        return new DataView(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
      }
      if (ArrayBuffer.isView(value)) return new value.constructor(value);
      if (seen.indexOf(value) >= 0) return seen[seen.indexOf(value) + 1];
      var out;
      if (Array.isArray(value)) {
        out = [];
        seen.push(value, out);
        for (var i = 0; i < value.length; i++) out.push(clone(value[i], seen));
        return out;
      }
      if (typeof Map !== 'undefined' && value instanceof Map) {
        out = new Map();
        seen.push(value, out);
        value.forEach(function (v, k) { out.set(clone(k, seen), clone(v, seen)); });
        return out;
      }
      if (typeof Set !== 'undefined' && value instanceof Set) {
        out = new Set();
        seen.push(value, out);
        value.forEach(function (v) { out.add(clone(v, seen)); });
        return out;
      }
      out = {};
      seen.push(value, out);
      for (var key in value) if (Object.prototype.hasOwnProperty.call(value, key)) out[key] = clone(value[key], seen);
      return out;
    };
    window.structuredClone = function (value) { return clone(value, []); };
  }

  if (!Object.hasOwn) {
    Object.hasOwn = function (obj, key) {
      return Object.prototype.hasOwnProperty.call(obj, key);
    };
  }

  function at(n) {
    var len = this.length >>> 0;
    var k = Math.trunc(Number(n)) || 0;
    if (k < 0) k += len;
    if (this.charAt) return k < 0 || k >= len ? undefined : this.charAt(k);
    return k < 0 || k >= len ? undefined : this[k];
  }
  if (!Array.prototype.at) {
    Object.defineProperty(Array.prototype, 'at', { value: at, writable: true, configurable: true });
  }
  if (!String.prototype.at) {
    Object.defineProperty(String.prototype, 'at', { value: at, writable: true, configurable: true });
  }

  if (!String.prototype.replaceAll) {
    String.prototype.replaceAll = function (search, replacement) {
      if (search instanceof RegExp) {
        if (!search.global) throw new TypeError('replaceAll requires a global RegExp');
        return this.replace(search, replacement);
      }
      var find = String(search);
      var parts = this.split(find);
      if (typeof replacement !== 'function') return parts.join(String(replacement));
      var out = parts[0];
      for (var i = 1; i < parts.length; i++) out += String(replacement(find, 0, this)) + parts[i];
      return out;
    };
  }

  function toNodes(args) {
    var out = [];
    for (var i = 0; i < args.length; i++) {
      var v = args[i];
      out.push(v && v.nodeType ? v : document.createTextNode(String(v)));
    }
    return out;
  }
  function replaceChildren() {
    while (this.firstChild) this.removeChild(this.firstChild);
    var nodes = toNodes(arguments);
    for (var i = 0; i < nodes.length; i++) this.appendChild(nodes[i]);
  }
  var protos = [
    typeof Element !== 'undefined' ? Element.prototype : null,
    typeof Document !== 'undefined' ? Document.prototype : null,
    typeof DocumentFragment !== 'undefined' ? DocumentFragment.prototype : null
  ];
  for (var p = 0; p < protos.length; p++) {
    if (protos[p] && !protos[p].replaceChildren) {
      Object.defineProperty(protos[p], 'replaceChildren', { value: replaceChildren, writable: true, configurable: true });
    }
  }

  function scrollToPos(node, arg, maybeY) {
    var top = 0;
    var left = 0;
    if (arg && typeof arg === 'object') {
      if (typeof arg.top === 'number') top = arg.top;
      if (typeof arg.left === 'number') left = arg.left;
    } else {
      left = Number(arg) || 0;
      top = Number(maybeY) || 0;
    }
    node.scrollTop = top;
    node.scrollLeft = left;
  }
  var scrollable = [
    typeof Element !== 'undefined' ? Element.prototype : null,
    typeof Window !== 'undefined' ? Window.prototype : null
  ];
  for (var p2 = 0; p2 < scrollable.length; p2++) {
    var proto = scrollable[p2];
    if (!proto) continue;
    if (!proto.scrollTo) {
      Object.defineProperty(proto, 'scrollTo', {
        value: function (x, y) { scrollToPos(this, x, y); },
        writable: true,
        configurable: true
      });
    }
    if (!proto.scrollBy) {
      Object.defineProperty(proto, 'scrollBy', {
        value: function (x, y) {
          var dx = 0;
          var dy = 0;
          if (x && typeof x === 'object') {
            dx = Number(x.left) || 0;
            dy = Number(x.top) || 0;
          } else {
            dx = Number(x) || 0;
            dy = Number(y) || 0;
          }
          this.scrollLeft = (this.scrollLeft || 0) + dx;
          this.scrollTop = (this.scrollTop || 0) + dy;
        },
        writable: true,
        configurable: true
      });
    }
  }
})();
