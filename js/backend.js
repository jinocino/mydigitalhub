'use strict';
/* My Digital Hub per iPhone: stesso archivio e stesse regole del programma Windows
   (server.py / core.py), ma tutto dentro il telefono. Sul dispositivo viene salvato
   solo il file cifrato (identico a data/vault.mdh): esportandolo lo si apre sul PC
   e viceversa. Nessun dato lascia il telefono. */
const HubBackend = (() => {
  const C = HubCatalog;
  const SECRET_KEYS = ['password', 'pin', 'puk', 'codice_livello2', 'codici_recupero'];
  const MIN_PASSWORD_LEN = 5;
  const AUTO_LOCK_MS = 5 * 60 * 1000;        // come sul PC: 5 minuti senza attività
  const HIDDEN_LOCK_MS = 60 * 1000;          // app in background per più di 1 minuto
  const ICON_SIZE = 128, ICON_RADIUS = 0.28, ICON_UPLOAD_MAX = 2000000;
  const DEVICE = 'iPhone';

  // ---------- storage (IndexedDB: solo testo cifrato) ----------
  const DB = (() => {
    let dbp = null;
    const open = () => dbp || (dbp = new Promise((ok, ko) => {
      const r = indexedDB.open('mydigitalhub', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error);
    }));
    const tx = async (mode, fn) => { const db = await open(); return new Promise((ok, ko) => { const t = db.transaction('kv', mode); const req = fn(t.objectStore('kv')); t.oncomplete = () => ok(req && req.result); t.onerror = () => ko(t.error); t.onabort = () => ko(t.error || Error('Salvataggio non riuscito')); }); };
    return { get: k => tx('readonly', s => s.get(k)), set: (k, v) => tx('readwrite', s => s.put(v, k)) };
  })();

  // ---------- stato ----------
  let envelope = null;     // testo cifrato attuale (= file .mdh)
  let vault = null, keyring = null, mustChange = false, viaAdmin = false;
  let lastActivity = Date.now(), hiddenAt = 0;
  let saveChain = Promise.resolve();
  const ready = DB.get('vault').then(v => { envelope = v || null; }).catch(() => { envelope = null; });
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) { /* facoltativo */ }

  const hex = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('');
  const nowIso = () => { const d = new Date(), p = v => String(v).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
  const clone = o => JSON.parse(JSON.stringify(o));
  const str = (v, n) => String(v ?? '').slice(0, n);
  class ApiError extends Error { constructor(msg, status = 400, extra = {}) { super(msg); this.status = status; this.extra = extra; } }

  // ---------- core.py ----------
  function freshCatalog() {
    const items = [];
    for (const [category, names] of Object.entries(C.CATALOG)) for (const name of names.split('|'))
      items.push({ id: hex(8), name, category, status: 'Da compilare', favorite: false, accounts: [] });
    return { schema_version: 3, categories: [...C.CATEGORIES], items, ui: { theme: 'dark' } };
  }
  function newAccount(label = 'Principale', fields = {}) {
    const empty = {}; for (const k of C.EXTRA_FIELDS) empty[k] = ''; Object.assign(empty, fields);
    return { id: hex(8), label, status: 'Attivo', favorite: false, fields: empty, profiles: [], linked_services: [] };
  }
  function newProfile(name = 'Nuovo servizio') { return { id: hex(8), name, server: '', nickname: '', username: '', password: '', notes: '' }; }
  function normalizeVault(data) {
    if (!data || typeof data !== 'object' || !Array.isArray(data.items)) throw new ApiError('Struttura archivio non valida');
    const r = clone(data);
    r.schema_version = 3;
    if (!Array.isArray(r.categories)) r.categories = [...C.CATEGORIES];
    if (!r.ui || typeof r.ui !== 'object') r.ui = {};
    r.ui.theme = 'dark';
    for (const item of r.items) {
      if (!item || typeof item !== 'object') throw new ApiError('Scheda danneggiata');
      if (!item.id) item.id = hex(8);
      if (!Array.isArray(item.accounts)) item.accounts = [];
      if (!('favorite' in item)) item.favorite = false;
      const legacy = {}; for (const k of C.EXTRA_FIELDS) if (item[k]) legacy[k] = item[k];
      if (Object.keys(legacy).length) {
        const label = item.username ? String(item.username).slice(0, 45) : item.email ? String(item.email).slice(0, 45) : 'Principale';
        item.accounts.push(newAccount(label, legacy));
      }
      for (const k of C.EXTRA_FIELDS) delete item[k];
      for (const a of item.accounts) {
        if (!a.id) a.id = hex(8);
        if (!a.fields || typeof a.fields !== 'object') { a.fields = {}; for (const k of C.EXTRA_FIELDS) a.fields[k] = a[k] || ''; }
        for (const k of C.EXTRA_FIELDS) if (!(k in a.fields)) a.fields[k] = '';
        for (const [k, v] of [['label', 'Principale'], ['status', 'Attivo'], ['favorite', false], ['profiles', []], ['linked_services', []]]) if (!(k in a)) a[k] = clone(v);
      }
    }
    return r;
  }

  async function persist(text) { await DB.set('vault', text); envelope = text; }
  function save() {
    const job = saveChain.then(async () => {
      if (!vault || !keyring) throw new ApiError('Archivio non sbloccato', 401);
      vault.saved_at = nowIso(); vault.saved_on = DEVICE;
      await persist(await HubCrypto.seal(vault, keyring));
    });
    saveChain = job.catch(() => {});
    return job;
  }
  function lock() { vault = null; keyring = null; mustChange = false; viaAdmin = false; }

  // ---------- icone (branding.py) ----------
  const normalize = v => String(v ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const hostOf = url => { url = String(url || '').trim(); if (!url) return ''; if (!url.includes('://')) url = 'https://' + url; try { let h = new URL(url).hostname.toLowerCase(); return h.startsWith('www.') ? h.slice(4) : h; } catch (e) { return ''; } };
  const bundled = name => C.ICON_FILES[name] ? `icons/${C.ICON_FILES[name]}.png` : null;
  const indexes = (() => {
    const byName = {}, byPart = {}, byDomain = {};
    for (const n of Object.values(C.CATALOG).flatMap(g => g.split('|'))) {
      if (!bundled(n)) continue;
      byName[normalize(n)] ??= n;
      for (const part of n.split(/\s*\/\s*|[()]/)) { const k = normalize(part); if (k.length >= 3) byPart[k] ??= n; }
    }
    for (const [n, d] of Object.entries(C.ICON_DOMAINS)) if (bundled(n)) byDomain[d.toLowerCase()] = n;
    return { byName, byPart, byDomain };
  })();
  function alias(name) {
    let target = C.ICON_ALIASES[name];
    if (target === undefined) { const k = normalize(name); const hit = Object.entries(C.ICON_ALIASES).find(([a]) => normalize(a) === k); target = hit && hit[1]; }
    if (!target) return null;
    if (target.startsWith('asset:')) return 'icons/aliases/' + target.slice(6);
    return bundled(target);
  }
  function byDomain(website) {
    const host = hostOf(website); if (!host) return null;
    const labels = host.split('.');
    for (let i = 0; i < labels.length - 1; i++) { const hit = indexes.byDomain[labels.slice(i).join('.')]; if (hit) return bundled(hit); }
    return null;
  }
  function resolveBundled(name, website = '') {
    name = String(name || '').trim();
    if (!name) return byDomain(website);
    const hit = bundled(name) || alias(name); if (hit) return hit;
    const k = normalize(name);
    if (k) { const t = indexes.byName[k] || indexes.byPart[k]; if (t) return bundled(t); }
    return byDomain(website);
  }
  const customSrc = item => item && item.icon && item.icon.png ? 'data:image/png;base64,' + item.icon.png : '';
  function iconVersion(item) {
    if (item.icon && item.icon.sha) return 'c' + String(item.icon.sha).slice(0, 16);
    const p = resolveBundled(item.name, item.website); return p ? 'b' + p : 'none';
  }
  function logoForName(name) {
    const item = vault && vault.items.find(p => p.name === name);
    return customSrc(item) || resolveBundled(item ? item.name : name, item ? item.website : '') || '';
  }

  async function makeIconPng(buf, fit, bg) {
    let bmp;
    try { bmp = await createImageBitmap(new Blob([buf])); }
    catch (e) {
      bmp = await new Promise((ok, ko) => { const url = URL.createObjectURL(new Blob([buf])); const im = new Image(); im.onload = () => { URL.revokeObjectURL(url); ok(im); }; im.onerror = () => { URL.revokeObjectURL(url); ko(); }; im.src = url; })
        .catch(() => { throw new ApiError('Seleziona una vera immagine PNG, JPG o WEBP.'); });
    }
    let w = bmp.width, h = bmp.height;
    if (!w || !h) throw new ApiError('Seleziona una vera immagine PNG, JPG o WEBP.');
    if (w * h > 40000000) throw new ApiError('Immagine troppo grande.');
    const scale = Math.min(1, 1024 / Math.max(w, h));
    const src = document.createElement('canvas'); src.width = Math.max(1, Math.round(w * scale)); src.height = Math.max(1, Math.round(h * scale));
    const sx = src.getContext('2d'); sx.drawImage(bmp, 0, 0, src.width, src.height);
    // togli i bordi trasparenti
    const px = sx.getImageData(0, 0, src.width, src.height).data;
    let x0 = src.width, y0 = src.height, x1 = -1, y1 = -1;
    for (let y = 0; y < src.height; y++) for (let x = 0; x < src.width; x++) if (px[(y * src.width + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) { x0 = 0; y0 = 0; x1 = src.width - 1; y1 = src.height - 1; }
    w = x1 - x0 + 1; h = y1 - y0 + 1;
    const S = ICON_SIZE, out = document.createElement('canvas'); out.width = S; out.height = S;
    const o = out.getContext('2d');
    o.beginPath(); o.roundRect(0, 0, S, S, S * ICON_RADIUS); o.clip();
    const fill = { white: '#ffffff', dark: '#111a35' }[bg];
    if (fill) { o.fillStyle = fill; o.fillRect(0, 0, S, S); }
    o.imageSmoothingQuality = 'high';
    if (fit === 'cover') { const side = Math.min(w, h); o.drawImage(src, x0 + (w - side) / 2, y0 + (h - side) / 2, side, side, 0, 0, S, S); }
    else { const inner = Math.round(S * 0.8), k = inner / Math.max(w, h), dw = w * k, dh = h * k; o.drawImage(src, x0, y0, w, h, (S - dw) / 2, (S - dh) / 2, dw, dh); }
    const blob = await new Promise(ok => out.toBlob(ok, 'image/png'));
    return new Uint8Array(await blob.arrayBuffer());
  }

  // ---------- server.py ----------
  const normName = (v, limit = 160) => { v = String(v ?? '').trim(); if (!v || v.length > limit) throw new ApiError(`Nome obbligatorio (massimo ${limit} caratteri).`); return v; };
  const findPlatform = pid => vault.items.find(p => p.id === pid);
  const findAccount = (p, aid) => p ? (p.accounts || []).find(a => a.id === aid) : undefined;
  const findProfile = (a, rid) => a ? (a.profiles || []).find(p => p.id === rid) : undefined;

  function filteredVault() {
    const state = clone(vault);
    for (const p of state.items) {
      const real = vault.items.find(x => x.id === p.id);
      p.icon_v = iconVersion(real); p.icon_custom = p.icon_v.startsWith('c');
      p.icon_src = customSrc(real) || resolveBundled(real.name, real.website) || '';
      delete p.icon;
      for (const a of p.accounts || []) {
        a.fields = a.fields || {}; a.has_secrets = a.has_secrets || {};
        for (const k of SECRET_KEYS) { a.has_secrets[k] = !!a.fields[k]; a.fields[k] = null; }
        for (const pf of a.profiles || []) { pf.has_password = !!pf.password; pf.password = null; }
      }
    }
    return state;
  }

  function actionApply(payload) {
    const what = payload.action, V = vault;
    if (what === 'add_category') {
      const name = normName(payload.name, 55);
      if (V.categories.some(x => x.toLowerCase() === name.toLowerCase())) throw new ApiError('La categoria esiste già.');
      V.categories.push(name);
    } else if (what === 'rename_category') {
      const old = payload.old, name = normName(payload.name, 55);
      if (!V.categories.includes(old)) throw new ApiError('Categoria non trovata.');
      if (name !== old && V.categories.some(c => c.toLowerCase() === name.toLowerCase())) throw new ApiError('Nome già presente.');
      V.categories[V.categories.indexOf(old)] = name;
      for (const x of V.items) if (x.category === old) x.category = name;
    } else if (what === 'delete_category') {
      const name = payload.name;
      if (!V.categories.includes(name)) throw new ApiError('Categoria inesistente.');
      if (V.categories.length < 2) throw new ApiError('È necessaria almeno una categoria.');
      const target = V.categories.find(c => c !== name);
      V.categories.splice(V.categories.indexOf(name), 1);
      for (const p of V.items) if (p.category === name) p.category = target;
    } else if (what === 'add_platform') {
      const name = normName(payload.name), cat = payload.category;
      if (!V.categories.includes(cat)) throw new ApiError('Categoria non valida.');
      if (V.items.some(p => p.name.toLowerCase() === name.toLowerCase())) throw new ApiError('Servizio già presente nel catalogo.');
      const obj = { id: hex(8), name, category: cat, favorite: false, status: 'Da compilare', accounts: [], notes: '', website: str(payload.website, 512), archived: false, tags: [], last_opened: '', visit_count: 0 };
      V.items.push(obj); return { platform_id: obj.id };
    } else if (['edit_platform', 'delete_platform', 'toggle_platform_favorite', 'toggle_platform_archive', 'mark_platform_seen', 'reset_platform_icon'].includes(what)) {
      const p = findPlatform(payload.platform_id); if (!p) throw new ApiError('Servizio inesistente.');
      if (what === 'delete_platform') V.items.splice(V.items.indexOf(p), 1);
      else if (what === 'reset_platform_icon') delete p.icon;
      else if (what === 'toggle_platform_favorite') p.favorite = !p.favorite;
      else if (what === 'toggle_platform_archive') p.archived = !p.archived;
      else if (what === 'mark_platform_seen') { p.last_opened = nowIso(); p.visit_count = (parseInt(p.visit_count, 10) || 0) + 1; }
      else {
        p.name = normName(payload.name);
        if (!V.categories.includes(payload.category)) throw new ApiError('Categoria non valida.');
        p.category = payload.category; p.website = str(payload.website, 512); p.notes = str(payload.notes, 5000);
        p.tags = (payload.tags || []).map(x => String(x).slice(0, 40)).filter(x => x.trim()).slice(0, 20);
      }
    } else if (['add_account', 'edit_account', 'delete_account', 'toggle_account_favorite'].includes(what)) {
      const p = findPlatform(payload.platform_id); if (!p) throw new ApiError('Piattaforma non trovata.');
      if (what === 'add_account') {
        const label = normName(payload.label, 85), fields = {};
        for (const k of C.EXTRA_FIELDS) fields[k] = str((payload.fields || {})[k] || '', 20000);
        const a = newAccount(label, fields);
        a.status = str(payload.status || 'Attivo', 36); a.tags = (payload.tags || []).map(t => String(t).slice(0, 40)).slice(0, 20);
        (p.accounts = p.accounts || []).push(a); p.status = 'Attivo'; a.updated_at = nowIso();
        return { account_id: a.id };
      }
      const a = findAccount(p, payload.account_id); if (!a) throw new ApiError('Account non trovato.');
      if (what === 'delete_account') p.accounts.splice(p.accounts.indexOf(a), 1);
      else if (what === 'toggle_account_favorite') a.favorite = !a.favorite;
      else {
        a.label = normName(payload.label, 85); a.status = str(payload.status || 'Attivo', 36);
        const fields = payload.fields || {}; a.fields = a.fields || {};
        for (const k of C.EXTRA_FIELDS) if (k in fields) a.fields[k] = str(fields[k] || '', 20000);
        a.tags = (payload.tags || []).map(t => String(t).slice(0, 40)).filter(t => t.trim()).slice(0, 20);
        a.updated_at = nowIso();
      }
      if (!p.accounts.length) p.status = 'Da compilare';
    } else if (['add_profile', 'edit_profile', 'delete_profile'].includes(what)) {
      const p = findPlatform(payload.platform_id), a = findAccount(p, payload.account_id);
      if (!a) throw new ApiError('Account inesistente.');
      let pf;
      if (what === 'add_profile') { pf = newProfile(normName(payload.name, 100)); (a.profiles = a.profiles || []).push(pf); }
      else {
        pf = findProfile(a, payload.profile_id); if (!pf) throw new ApiError('Profilo inesistente.');
        if (what === 'delete_profile') a.profiles.splice(a.profiles.indexOf(pf), 1);
      }
      if (what !== 'delete_profile') {
        for (const k of ['name', 'server', 'nickname', 'username', 'password', 'notes']) if (k in payload) pf[k] = str(payload[k] || '', 5000);
        return { profile_id: pf.id };
      }
    } else if (what === 'add_link' || what === 'delete_link') {
      const p = findPlatform(payload.platform_id), a = findAccount(p, payload.account_id);
      if (!a) throw new ApiError('Account non trovato.');
      if (what === 'add_link') {
        const target = findPlatform(payload.target_platform_id); if (!target) throw new ApiError('Piattaforma collegata inesistente.');
        const ta = payload.target_account_id ? findAccount(target, payload.target_account_id) : null;
        const link = { id: hex(8), platform_id: target.id, account_id: ta ? ta.id : '', label: str(payload.label || target.name, 150), method: str(payload.method || 'Collegamento', 150) };
        (a.linked_services = a.linked_services || []).push(link); return { link_id: link.id };
      }
      a.linked_services = (a.linked_services || []).filter(x => x.id !== payload.link_id);
    } else throw new ApiError('Azione sconosciuta.');
    return {};
  }

  async function verifyBytes(bytes, password) {
    const text = new TextDecoder().decode(bytes);
    const opened = await HubCrypto.open(text, password);
    const data = normalizeVault(opened.vault);
    return { text, opened, data, info: {
      saved_at: String(data.saved_at || ''), saved_on: String(data.saved_on || ''),
      platforms: data.items.length,
      accounts: data.items.reduce((s, i) => s + (i.accounts || []).length, 0),
      profiles: data.items.reduce((s, i) => s + (i.accounts || []).reduce((t, a) => t + (a.profiles || []).length, 0), 0),
    } };
  }
  /** Sostituisce l'archivio del telefono con quello importato (copia di sicurezza del precedente). */
  async function adopt(v) {
    await saveChain;
    if (envelope) await DB.set('vault_prev', envelope);
    vault = v.data; keyring = v.opened.keyring; viaAdmin = v.opened.viaAdmin;
    await save();
  }

  // ---------- router ----------
  async function handle(path, query, method, body, headers) {
    await ready;
    const json = () => { try { return JSON.parse(typeof body === 'string' ? body : new TextDecoder().decode(body || new Uint8Array())); } catch (e) { return {}; } };
    const bytes = () => body instanceof ArrayBuffer ? new Uint8Array(body) : body instanceof Uint8Array ? body : new TextEncoder().encode(String(body || ''));
    const unlocked = () => vault !== null;
    if (path === '/api/status') return { ok: true, locked: !unlocked() || mustChange, setup: !envelope, version: '4.0-iphone', local: true };
    if (path === '/api/ping') {
      if (unlocked() && Date.now() - lastActivity > AUTO_LOCK_MS) lock();
      if (json().active && unlocked()) lastActivity = Date.now();
      return { ok: true, locked: !unlocked() };
    }
    if (path === '/api/setup' || path === '/api/login') {
      const password = String(json().password || '');
      if (path === '/api/setup') {
        if (envelope) throw new ApiError('Esiste già un archivio. Accedi con la tua password.', 409);
        const admin = String(json().admin_password || '');
        if (password.length < MIN_PASSWORD_LEN) throw new ApiError(`Usa almeno ${MIN_PASSWORD_LEN} caratteri.`);
        if (admin.length < MIN_PASSWORD_LEN) throw new ApiError(`La password universale deve avere almeno ${MIN_PASSWORD_LEN} caratteri.`);
        if (admin === password) throw new ApiError('La password universale deve essere diversa da quella normale.');
        keyring = await HubCrypto.newKeyring(password, admin); vault = freshCatalog(); mustChange = false; viaAdmin = false;
        await save();
      } else {
        if (!envelope) throw new ApiError('Nessun archivio: crea prima la password.', 409);
        try { const o = await HubCrypto.open(envelope, password); vault = normalizeVault(o.vault); keyring = o.keyring; viaAdmin = o.viaAdmin; }
        catch (e) { lock(); throw new ApiError('Password errata o archivio non leggibile.', 401); }
        mustChange = password.length < MIN_PASSWORD_LEN && !viaAdmin;
      }
      lastActivity = Date.now();
      return { ok: true, must_change: mustChange };
    }
    if (path === '/api/import_file') {
      // Primo avvio (o archivio sostituito dalla schermata di accesso): file dal PC.
      const pwd = headers['X-Backup-Password'] || '';
      const v = await verifyBytes(bytes(), pwd).catch(e => { throw new ApiError(e.message || 'File non valido.'); });
      await adopt(v);
      mustChange = pwd.length < MIN_PASSWORD_LEN && !viaAdmin; lastActivity = Date.now();
      return { ok: true, must_change: mustChange, ...v.info };
    }
    if (!unlocked()) throw new ApiError('Sessione scaduta. Accedi di nuovo.', 401);
    if (mustChange && !['/api/change_password', '/api/logout', '/api/close'].includes(path))
      throw new ApiError('Imposta prima una nuova password.', 403, { must_change: true });
    lastActivity = Date.now();
    switch (path) {
      case '/api/state': return { ok: true, vault: filteredVault(), domains: C.ICON_DOMAINS, templates: C.PROFILE_HINTS, has_admin: !!keyring.admin, via_admin: viaAdmin };
      case '/api/account': {
        const a = findAccount(findPlatform(query.get('pid')), query.get('aid'));
        if (!a) throw new ApiError('Account inesistente.', 404);
        return { ok: true, account: clone(a) };
      }
      case '/api/logout': case '/api/close': lock(); return { ok: true };
      case '/api/mutate': { const r = actionApply(json()); await save(); return { ok: true, ...r }; }
      case '/api/secret': {
        const d = json(), a = findAccount(findPlatform(d.platform_id), d.account_id);
        if (!a) throw new ApiError('Account non trovato.', 404);
        if (!SECRET_KEYS.includes(d.key)) throw new ApiError('Campo non valido.');
        return { ok: true, value: (a.fields || {})[d.key] || '' };
      }
      case '/api/profile_secret': {
        const d = json(), pf = findProfile(findAccount(findPlatform(d.platform_id), d.account_id), d.profile_id);
        if (!pf) throw new ApiError('Profilo inesistente.', 404);
        return { ok: true, value: pf.password || '' };
      }
      case '/api/change_password': {
        const d = json(), old = String(d.old || ''), nw = String(d.new || '');
        await saveChain;
        if (!(await HubCrypto.opens(keyring, old))) throw new ApiError('Password attuale errata.');
        if (nw.length < MIN_PASSWORD_LEN) throw new ApiError('Usa almeno 5 caratteri per la nuova password.');
        // la password universale (keyring.admin) resta com'è
        const prev = keyring.user;
        keyring.user = await HubCrypto.wrap(keyring.dk, nw);
        try { await save(); } catch (e) { keyring.user = prev; throw e; }
        mustChange = false; viaAdmin = false; return { ok: true };
      }
      case '/api/set_admin': {
        const admin = String(json().admin || '');
        if (keyring.admin) throw new ApiError('La password universale è già impostata e non si può cambiare.');
        if (admin.length < MIN_PASSWORD_LEN) throw new ApiError(`Usa almeno ${MIN_PASSWORD_LEN} caratteri per la password universale.`);
        keyring.admin = await HubCrypto.wrap(keyring.dk, admin);
        try { await save(); } catch (e) { keyring.admin = null; throw e; }
        return { ok: true };
      }
      case '/api/backup': { await save(); return { __binary: envelope }; }
      case '/api/verify': case '/api/restore': {
        const pwd = headers['X-Backup-Password'] || '';
        const v = await verifyBytes(bytes(), pwd).catch(e => { throw new ApiError(e.message || 'Backup non valido.'); });
        if (path === '/api/verify') return { ok: true, ...v.info };
        await adopt(v);
        mustChange = pwd.length < MIN_PASSWORD_LEN && !viaAdmin;
        return { ok: true, restored: true, safety_copy: 'copia precedente conservata sul telefono' };
      }
      case '/api/upload_icon': {
        const pid = query.get('pid'), fit = query.get('fit') || 'contain', bg = query.get('bg') || 'none';
        if (!['cover', 'contain'].includes(fit) || !['none', 'white', 'dark'].includes(bg)) throw new ApiError('Opzioni logo non valide.');
        const data = bytes(); if (data.length > ICON_UPLOAD_MAX) throw new ApiError('Immagine troppo grande (massimo 2 MB).');
        const png = await makeIconPng(data, fit, bg);
        const p = findPlatform(pid); if (!p) throw new ApiError('Servizio non valido.', 404);
        p.icon = { png: HubCrypto.b64.enc(png), sha: (await HubCrypto.sha256hex(png)).slice(0, 16) };
        await save(); return { ok: true, icon_v: iconVersion(p) };
      }
    }
    throw new ApiError('Percorso sconosciuto.', 404);
  }

  // Le chiamate '/api/...' dell'interfaccia vengono servite qui, senza rete.
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!String(url).startsWith('/api/')) return realFetch(input, init);
    const u = new URL(url, 'https://hub.local');
    const headers = {}; const h = init.headers || {};
    if (h instanceof Headers) h.forEach((v, k) => { headers[k] = v; }); else Object.assign(headers, h);
    for (const k of Object.keys(headers)) if (k.toLowerCase() === 'x-backup-password') headers['X-Backup-Password'] = headers[k];
    try {
      const r = await handle(u.pathname, u.searchParams, init.method || 'GET', init.body, headers);
      if (r && r.__binary !== undefined) return new Response(new Blob([r.__binary], { type: 'application/octet-stream' }), { status: 200 });
      return new Response(JSON.stringify(r), { status: 200, headers: { 'Content-Type': 'application/json' } });
    } catch (e) {
      if (!(e instanceof ApiError)) console.error(e);
      const status = e instanceof ApiError ? e.status : 500;
      const msg = e instanceof ApiError ? e.message : 'Operazione non riuscita. Controlla i dati o il backup.';
      return new Response(JSON.stringify({ ok: false, error: msg, ...(e.extra || {}) }), { status, headers: { 'Content-Type': 'application/json' } });
    }
  };

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > HIDDEN_LOCK_MS) lock();
  });

  return {
    logoForName,
    /** Testo cifrato attuale, subito disponibile (serve per condividere senza attese). */
    currentEnvelope: () => envelope,
    pendingSave: () => saveChain,
    hasVault: async () => { await ready; return !!envelope; },
    isLocked: () => vault === null,
  };
})();
