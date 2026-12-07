/* In-memory implementation of the File System Access directory/file handle API, for Node tests. */
class NotFound extends Error { constructor(m) { super(m); this.name = 'NotFoundError'; } }
class Mismatch extends Error { constructor(m) { super(m); this.name = 'TypeMismatchError'; } }

class FileH {
  constructor(name, parent) { this.kind = 'file'; this.name = name; this.parent = parent; this.data = ''; }
  async getFile() { const d = this.data; return { name: this.name, text: async () => (typeof d === 'string' ? d : String(d)), size: String(d).length }; }
  async createWritable() {
    const self = this; let buf = '';
    return { write: async (x) => { buf += typeof x === 'string' ? x : '[blob]'; }, close: async () => { self.data = buf; } };
  }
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
    const f = new FileH(n, this); this.kids.set(n, f); return f;
  }
  async removeEntry(n) { if (!this.kids.has(n)) throw new NotFound(n); this.kids.delete(n); }
  async *entries() { for (const [n, h] of this.kids) yield [n, h]; }
  tree(prefix = '') {
    let out = [];
    for (const [n, h] of this.kids) out = out.concat(h.kind === 'directory' ? h.tree(prefix + n + '/') : [prefix + n]);
    return out;
  }
}
module.exports = { DirH, FileH };
