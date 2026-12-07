/* Feature Tracker — memfs: an in-memory folder that behaves like a File System Access directory handle.
 * It lets the whole app (model, editor, player) run in browsers that cannot open folders (Firefox, Android) and lets a single
 * .ftproj file be opened as a normal project. DOM-free (uses Blob/File when present). */
(function (g) {
  'use strict';
  const FT = g.FT;
  class NotFound extends Error { constructor(m) { super(m); this.name = 'NotFoundError'; } }
  class Mismatch extends Error { constructor(m) { super(m); this.name = 'TypeMismatchError'; } }
  const mkFile = (parts, name, type, time) => (typeof g.File === 'function' ? new g.File(parts, name, { type: type || '', lastModified: time }) : { name, size: 0, lastModified: time, text: async () => parts.join('') });

  class FileH {
    constructor(name) { this.kind = 'file'; this.name = name; this.chunks = []; this.time = Date.now(); this.type = ''; }
    async getFile() { return mkFile(this.chunks, this.name, this.type, this.time); }
    async createWritable() {
      const self = this; const buf = [];
      return {
        write: async (x) => { buf.push(x && x.type === 'write' ? x.data : x); },
        close: async () => { self.chunks = buf; self.time = Date.now(); const b = buf.find((x) => x && x.type); self.type = (b && b.type) || ''; },
      };
    }
    async isSameEntry(o) { return o === this; }
  }
  class DirH {
    constructor(name) { this.kind = 'directory'; this.name = name; this.kids = new Map(); }
    async getDirectoryHandle(n, o) {
      const k = this.kids.get(n);
      if (k) { if (k.kind !== 'directory') throw new Mismatch(n); return k; }
      if (!(o && o.create)) throw new NotFound(n);
      const d = new DirH(n); this.kids.set(n, d); return d;
    }
    async getFileHandle(n, o) {
      const k = this.kids.get(n);
      if (k) { if (k.kind !== 'file') throw new Mismatch(n); return k; }
      if (!(o && o.create)) throw new NotFound(n);
      const f = new FileH(n); this.kids.set(n, f); return f;
    }
    async removeEntry(n) { if (!this.kids.has(n)) throw new NotFound(n); this.kids.delete(n); }
    async *entries() { for (const [n, h] of [...this.kids]) yield [n, h]; }
    async isSameEntry(o) { return o === this; }
  }
  FT.memfs = { create: (name) => new DirH(name || 'workspace'), isMem: (h) => h instanceof DirH, DirH, FileH };
})(globalThis);
