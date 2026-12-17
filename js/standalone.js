/* 지리 자료실 — claude.ai 밖(GitHub Pages 등)에서 열 때만 켜지는 브라우저 저장 모드.
   claude.ai 안에서는 window.claude가 먼저 있으므로 아무것도 하지 않아요. */
(function () {
  if (window.claude) return;
  if (/(^|\.)claude\.ai$|claudeusercontent\.com$|claude\.site$/.test(location.hostname)) return;
  if (!window.indexedDB) return;
  const LOCAL = (window.__GEO_LOCAL = {});
  const DBN = 'geo-local';
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const k in o) deepFreeze(o[k]); } return o; };
  const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

  /* IndexedDB */
  let dbp = null;
  function idb() {
    return (dbp ||= new Promise((ok, no) => {
      const r = indexedDB.open(DBN, 1);
      r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains('docs')) d.createObjectStore('docs'); if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs'); };
      r.onsuccess = () => { const d = r.result; d.onversionchange = () => { d.close(); dbp = null; }; ok(d); };
      r.onerror = () => no(r.error); r.onblocked = () => no(new Error('blocked'));
    }));
  }
  async function tx(store, mode, fn) {
    const d = await idb();
    return new Promise((ok, no) => { const t = d.transaction(store, mode); const s = t.objectStore(store); let res; const r = fn(s); if (r) r.onsuccess = () => (res = r.result); t.oncomplete = () => ok(res); t.onerror = () => no(t.error); t.onabort = () => no(t.error || new Error('abort')); });
  }
  async function allEntries(store) {
    const d = await idb();
    return new Promise((ok, no) => { const out = []; const t = d.transaction(store, 'readonly'); const c = t.objectStore(store).openCursor(); c.onsuccess = () => { const cur = c.result; if (cur) { out.push([cur.key, cur.value]); cur.continue(); } }; t.oncomplete = () => ok(out); t.onerror = () => no(t.error); });
  }

  /* 문서 저장소: 메모리 + IndexedDB + 탭 사이 동기화 */
  const docs = new Map(); const subs = new Set(); const leases = new Map();
  let loaded = null;
  const bc = 'BroadcastChannel' in window ? new BroadcastChannel('geo-local') : null;
  let fireT = 0;
  const fire = () => { if (fireT) return; fireT = setTimeout(() => { fireT = 0; for (const f of [...subs]) { try { f(); } catch (e) { console.error(e); } } }, 0); };
  if (bc) bc.onmessage = (e) => { const m = e.data || {}; if (m.t === 'doc') { if (m.v == null) docs.delete(m.p); else docs.set(m.p, m.v); fire(); } if (m.t === 'lease') { if (m.v) leases.set(m.p, m.v); else leases.delete(m.p); } if (m.t === 'reload') location.reload(); };
  function load() { return (loaded ||= allEntries('docs').then((es) => { for (const [k, v] of es) docs.set(k, v); })); }
  async function writeDoc(p, v) {
    if (v == null) docs.delete(p); else docs.set(p, v);
    fire(); if (bc) bc.postMessage({ t: 'doc', p, v: v == null ? null : v });
    try { await tx('docs', 'readwrite', (s) => (v == null ? s.delete(p) : s.put(v, p))); }
    catch (e) { throw { code: e && e.name === 'QuotaExceededError' ? 'quota_exceeded' : 'unavailable', message: String(e) }; }
  }
  const segs = (p) => String(p).split('/').filter(Boolean);
  const parentOf = (p) => segs(p).slice(0, -1).join('/');
  const meta = { fromCache: false, hasPendingWrites: false };
  const snapDoc = (p) => { const v = docs.get(p); const data = v === undefined ? undefined : deepFreeze(clone(v)); return { id: segs(p).pop(), exists: v !== undefined, data: () => data, metadata: meta }; };
  const merge = (a, b) => { for (const k in b) { const v = b[k]; if (v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' && !Array.isArray(a[k])) merge(a[k], v); else a[k] = v; } return a; };
  const OPS = { '==': (a, b) => a === b, '!=': (a, b) => a !== b, '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b, 'in': (a, b) => b.includes(a), 'not-in': (a, b) => !b.includes(a), 'array-contains': (a, b) => Array.isArray(a) && a.includes(b) };
  function docRef(p) {
    if (segs(p).length % 2) throw new TypeError('document path needs an even number of segments: ' + p);
    return {
      id: segs(p).pop(), path: p,
      async get() { await load(); return snapDoc(p); },
      async set(d) { await load(); await writeDoc(p, clone(d)); },
      async update(d) { await load(); if (!docs.has(p)) throw { code: 'invalid_argument', message: 'no document' }; await writeDoc(p, merge(clone(docs.get(p)), clone(d))); },
      async delete() { await load(); await writeDoc(p, null); },
      async acquire(o) {
        const now = Date.now(), cur = leases.get(p);
        if (cur && cur.exp > now && cur.holder !== o.holder) return { acquired: false, expiresAt: new Date(cur.exp).toISOString() };
        const v = { holder: o.holder, exp: now + Math.max(1000, Math.min(600000, o.ttlMs || 30000)) }; leases.set(p, v); if (bc) bc.postMessage({ t: 'lease', p, v });
        return { acquired: true, holder: o.holder, expiresAt: new Date(v.exp).toISOString() };
      },
      onSnapshot(next, err) { let last; const f = () => { const s = snapDoc(p); const key = JSON.stringify(docs.get(p)); if (key === last) return; last = key; next(s); }; load().then(() => { subs.add(f); f(); }).catch((e) => err && err({ code: 'unavailable', message: String(e) })); return () => subs.delete(f); },
      collection: (c) => collRef(p + '/' + c),
    };
  }
  function collRef(path, filt = [], ord = null, lim = 0) {
    if (segs(path).length % 2 === 0) throw new TypeError('collection path needs an odd number of segments: ' + path);
    const q = () => {
      let L = [...docs.keys()].filter((k) => parentOf(k) === path).map(snapDoc).filter((d) => filt.every(([f, op, v]) => OPS[op] && OPS[op]((d.data() || {})[f], v)));
      if (ord) L.sort((a, b) => { const x = (a.data() || {})[ord[0]], y = (b.data() || {})[ord[0]]; const c = x === y ? 0 : x === undefined ? 1 : y === undefined ? -1 : x < y ? -1 : 1; return ord[1] === 'desc' ? -c : c; });
      else L.sort((a, b) => (a.id < b.id ? -1 : 1));
      if (lim) L = L.slice(0, lim);
      return { docs: L, size: L.length, empty: !L.length, metadata: meta, docChanges: () => [] };
    };
    return {
      path,
      where: (f, op, v) => collRef(path, filt.concat([[f, op, v]]), ord, lim),
      orderBy: (f, dir) => collRef(path, filt, [f, dir || 'asc'], lim),
      limit: (n) => collRef(path, filt, ord, n),
      doc: (id) => docRef(path + '/' + (id || rid())),
      async add(d) { const r = docRef(path + '/' + rid()); await r.set(d); return r; },
      async get() { await load(); return q(); },
      onSnapshot(next, err) { let last; const f = () => { const s = q(); const key = s.docs.map((d) => d.id + JSON.stringify(docs.get(path + '/' + d.id))).join('|'); if (key === last) return; last = key; next(s); }; load().then(() => { subs.add(f); f(); }).catch((e) => err && err({ code: 'unavailable', message: String(e) })); return () => subs.delete(f); },
    };
  }
  const db = Object.freeze({ doc: docRef, collection: (p) => collRef(p) });

  /* 파일(그림·원본) 저장: 서비스 워커가 _blob/<id>로 내어 줘요 */
  LOCAL.blobBase = '_blob/';
  const assets = Object.freeze({
    async upload(blob, o) {
      if (!(blob instanceof Blob) || !blob.size) throw { code: 'invalid_request', message: 'empty' };
      const type = (o && o.type) || blob.type || 'application/octet-stream';
      const b = blob.type === type ? blob : new Blob([blob], { type });
      const id = rid() + rid().slice(0, 6);
      try { await tx('blobs', 'readwrite', (s) => s.put(b, id)); }
      catch (e) { throw { code: 'quota_or_state', message: String(e) }; }
      return { id, url: LOCAL.blobBase + id, sizeBytes: b.size, contentType: type };
    },
    async list() {
      const es = await allEntries('blobs'); const est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate().catch(() => ({})) : {};
      const bytes = es.reduce((s, [, b]) => s + (b && b.size || 0), 0);
      return { assets: es.map(([id, b]) => ({ id, url: LOCAL.blobBase + id, contentType: b.type, sizeBytes: b.size, createdAt: '' })), usage: { files: es.length, bytes, maxBytes: Math.max(bytes, est.quota || 2e9), maxFiles: 1e6 } };
    },
    async delete(id) { await tx('blobs', 'readwrite', (s) => s.delete(String(id).replace(/^.*\//, ''))); return { deleted: true }; },
  });
  const user = Object.freeze({ isOwner: async () => true, canEdit: async () => true, can: async () => true, id: async () => 'local', me: async () => ({ id: 'local', name: '', avatarUrl: '', color: '#1f5a3d', email: null, isOwner: true, canEdit: true }), profiles: async (ids) => Object.fromEntries([].concat(ids).map((i) => [i, { id: i, name: '', avatarUrl: '', color: '#888', email: null, isMe: i === 'local', guest: false, roles: null }])) });
  const downloads = Object.freeze({
    async save({ filename, data }) {
      const b = data instanceof Blob ? data : new Blob([data]); const u = URL.createObjectURL(b);
      const a = document.createElement('a'); a.href = u; a.download = filename || 'file'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 30000); return { status: 'saved' };
    },
  });

  /* AI: Anthropic API 키(이 브라우저에만 저장) */
  const KEY = 'geo-api-key';
  LOCAL.getKey = () => { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } };
  LOCAL.setKey = (k) => { try { if (k) localStorage.setItem(KEY, k); else localStorage.removeItem(KEY); } catch (e) {} };
  const MODELS = { quick: 'claude-haiku-5-5', default: 'claude-sonnet-5-5', complex: 'claude-opus-5-5' };
  async function b64(blob) { const u = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); }
  async function ask(input, o = {}, wantJson) {
    const key = LOCAL.getKey(); if (!key) throw { code: 'not_granted', message: 'no key' };
    const imgs = o.images ? [].concat(o.images instanceof FileList ? [...o.images] : o.images) : [];
    const content = [];
    for (const im of imgs.slice(0, 5)) content.push({ type: 'image', source: { type: 'base64', media_type: im.type || 'image/jpeg', data: await b64(im) } });
    const text = typeof input === 'string' ? input : input.map((m) => m.content).join('\n\n');
    content.push({ type: 'text', text: wantJson ? text + '\n\n다른 말 없이 JSON 값 하나만 답해.' : text });
    let r;
    try {
      r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', signal: o.signal, headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }, body: JSON.stringify({ model: MODELS[o.modelTier] || MODELS.default, max_tokens: 8000, messages: [{ role: 'user', content }] }) });
    } catch (e) { if (e && e.name === 'AbortError') throw { code: 'cancelled', message: 'aborted' }; throw { code: 'upstream_error', message: String(e) }; }
    if (!r.ok) {
      let msg = ''; try { msg = (await r.json()).error.message; } catch (e) {}
      if (r.status === 401 || r.status === 403) throw { code: 'not_granted', message: 'API 키가 올바르지 않아요. ' + msg, keyBad: true };
      if (r.status === 429) throw { code: 'rate_limited', message: msg };
      if (r.status === 400 && /credit|billing|balance/i.test(msg)) throw { code: 'rate_limited', reason: 'usage_limit', message: msg };
      if (r.status === 400 || r.status === 413) throw { code: 'invalid_request', message: msg };
      throw { code: 'upstream_error', message: msg };
    }
    const j = await r.json(); const out = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
    if (!out.trim()) throw { code: 'empty_completion', message: 'empty' };
    return { text: out, truncated: j.stop_reason === 'max_tokens' };
  }
  function parseJson(t) {
    try { return JSON.parse(t); } catch (e) {}
    const f = t.match(/```(?:json)?\s*([\s\S]*?)```/); if (f) { try { return JSON.parse(f[1]); } catch (e) {} }
    const a = Math.min(...['{', '['].map((c) => (t.indexOf(c) < 0 ? Infinity : t.indexOf(c)))); const z = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']'));
    if (a < z) { try { return JSON.parse(t.slice(a, z + 1)); } catch (e) {} }
    throw { code: 'invalid_json', message: 'no json', text: t };
  }
  const sample = Object.assign((input, o) => ask(input, o, false), {
    json: async (input, o) => { const r = await ask(input, o, true); if (r.truncated) throw { code: 'invalid_json', message: 'truncated', text: r.text }; return parseJson(r.text); },
    limits: async () => ({ maxPromptBytes: 262144, images: { maxCount: 5, maxInputBytes: 5e6, mediaTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] }, modelTiers: ['quick', 'default', 'complex'] }),
  });

  /* 백업 내보내기·가져오기 (zip) */
  function loadZip() { return (LOCAL._zip ||= new Promise((ok, no) => { if (window.fflate) return ok(window.fflate); const s = document.createElement('script'); s.src = 'lib/fflate.min.js'; s.onload = () => ok(window.fflate); s.onerror = no; document.head.append(s); })); }
  LOCAL.exportBackup = async (withOriginals, msg) => {
    await load(); const Z = await loadZip();
    const out = {}; const all = {}; for (const [k, v] of docs) all[k] = v;
    const original = new Set(); for (const k in all) if (k.startsWith('books/')) for (const c of all[k].chunks || []) if (c.id) original.add(c.id);
    if (!withOriginals) for (const k in all) if (k.startsWith('books/')) all[k] = { ...all[k], chunks: (all[k].chunks || []).filter((c) => !c.id) };
    const es = await allEntries('blobs'); const meta = {}; let n = 0;
    for (const [id, b] of es) {
      if (!withOriginals && original.has(id)) continue;
      out['blobs/' + id] = [new Uint8Array(await b.arrayBuffer()), { level: 0 }]; meta[id] = b.type; if (++n % 50 === 0 && msg) msg(`백업 만드는 중 · 파일 ${n}/${es.length}`);
    }
    out['docs.json'] = Z.strToU8(JSON.stringify({ v: 1, app: 'geo-library', at: Date.now(), docs: all, blobs: meta }));
    return new Blob([Z.zipSync(out)], { type: 'application/zip' });
  };
  LOCAL.importBackup = async (u8, replace, msg) => {
    await load(); const Z = await loadZip(); const files = Z.unzipSync(u8);
    if (!files['docs.json']) throw new Error('지리 자료실 백업 파일이 아니에요.');
    const data = JSON.parse(Z.strFromU8(files['docs.json'])); if (data.app !== 'geo-library') throw new Error('지리 자료실 백업 파일이 아니에요.');
    if (replace) { await tx('docs', 'readwrite', (s) => s.clear()); await tx('blobs', 'readwrite', (s) => s.clear()); docs.clear(); }
    let n = 0; const ids = Object.keys(data.blobs || {});
    for (const id of ids) { const u = files['blobs/' + id]; if (!u) continue; await tx('blobs', 'readwrite', (s) => s.put(new Blob([u], { type: data.blobs[id] }), id)); if (++n % 50 === 0 && msg) msg(`가져오는 중 · 파일 ${n}/${ids.length}`); }
    for (const [k, v] of Object.entries(data.docs || {})) { docs.set(k, v); await tx('docs', 'readwrite', (s) => s.put(v, k)); }
    if (bc) bc.postMessage({ t: 'reload' });
    return { docs: Object.keys(data.docs || {}).length, files: n };
  };
  LOCAL.persisted = async () => { try { return navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false; } catch (e) { return false; } };
  LOCAL.persist = async () => { try { return navigator.storage && navigator.storage.persist ? await navigator.storage.persist() : false; } catch (e) { return false; } };

  /* 서비스 워커 준비 */
  const swReady = (async () => {
    if (!('serviceWorker' in navigator)) { LOCAL.noSW = true; return; }
    try {
      await navigator.serviceWorker.register('sw.js');
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) await new Promise((ok) => { navigator.serviceWorker.addEventListener('controllerchange', ok, { once: true }); setTimeout(ok, 4000); });
      if (!navigator.serviceWorker.controller) LOCAL.noSW = true;
    } catch (e) { LOCAL.noSW = true; }
  })();
  LOCAL.persist();

  const caps = { db, user, assets, downloads };
  window.claude = Object.freeze({
    use: async (name) => {
      await swReady;
      if (name === 'sample') return LOCAL.getKey() ? sample : null;
      return caps[name] || null;
    },
  });
})();
