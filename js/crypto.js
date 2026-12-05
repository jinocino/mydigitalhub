'use strict';
/* Same format as the Windows program (core.py):
   scrypt(N=2^15, r=8, p=1, 32 bytes) + AES-256-GCM, AAD "MyDigitalHub-v1",
   envelope {version, algorithm, kdf, salt, nonce, ciphertext} in base64.
   Everything runs on the phone: nothing is sent anywhere. */
const HubCrypto = (() => {
  const AAD = new TextEncoder().encode('MyDigitalHub-v1');
  const N = 32768, R = 8, P = 1, DKLEN = 32;

  async function pbkdf2(passBytes, salt, len) {
    const key = await crypto.subtle.importKey('raw', passBytes, 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 1, hash: 'SHA-256' }, key, len * 8);
    return new Uint8Array(bits);
  }

  function salsa8(B, x) {
    // B: Uint32Array(16) in/out; x: scratch Uint32Array(16)
    for (let i = 0; i < 16; i++) x[i] = B[i];
    for (let i = 0; i < 8; i += 2) {
      let u;
      u = x[0] + x[12]; x[4] ^= (u << 7) | (u >>> 25);
      u = x[4] + x[0]; x[8] ^= (u << 9) | (u >>> 23);
      u = x[8] + x[4]; x[12] ^= (u << 13) | (u >>> 19);
      u = x[12] + x[8]; x[0] ^= (u << 18) | (u >>> 14);
      u = x[5] + x[1]; x[9] ^= (u << 7) | (u >>> 25);
      u = x[9] + x[5]; x[13] ^= (u << 9) | (u >>> 23);
      u = x[13] + x[9]; x[1] ^= (u << 13) | (u >>> 19);
      u = x[1] + x[13]; x[5] ^= (u << 18) | (u >>> 14);
      u = x[10] + x[6]; x[14] ^= (u << 7) | (u >>> 25);
      u = x[14] + x[10]; x[2] ^= (u << 9) | (u >>> 23);
      u = x[2] + x[14]; x[6] ^= (u << 13) | (u >>> 19);
      u = x[6] + x[2]; x[10] ^= (u << 18) | (u >>> 14);
      u = x[15] + x[11]; x[3] ^= (u << 7) | (u >>> 25);
      u = x[3] + x[15]; x[7] ^= (u << 9) | (u >>> 23);
      u = x[7] + x[3]; x[11] ^= (u << 13) | (u >>> 19);
      u = x[11] + x[7]; x[15] ^= (u << 18) | (u >>> 14);
      u = x[0] + x[3]; x[1] ^= (u << 7) | (u >>> 25);
      u = x[1] + x[0]; x[2] ^= (u << 9) | (u >>> 23);
      u = x[2] + x[1]; x[3] ^= (u << 13) | (u >>> 19);
      u = x[3] + x[2]; x[0] ^= (u << 18) | (u >>> 14);
      u = x[5] + x[4]; x[6] ^= (u << 7) | (u >>> 25);
      u = x[6] + x[5]; x[7] ^= (u << 9) | (u >>> 23);
      u = x[7] + x[6]; x[4] ^= (u << 13) | (u >>> 19);
      u = x[4] + x[7]; x[5] ^= (u << 18) | (u >>> 14);
      u = x[10] + x[9]; x[11] ^= (u << 7) | (u >>> 25);
      u = x[11] + x[10]; x[8] ^= (u << 9) | (u >>> 23);
      u = x[8] + x[11]; x[9] ^= (u << 13) | (u >>> 19);
      u = x[9] + x[8]; x[10] ^= (u << 18) | (u >>> 14);
      u = x[15] + x[14]; x[12] ^= (u << 7) | (u >>> 25);
      u = x[12] + x[15]; x[13] ^= (u << 9) | (u >>> 23);
      u = x[13] + x[12]; x[14] ^= (u << 13) | (u >>> 19);
      u = x[14] + x[13]; x[15] ^= (u << 18) | (u >>> 14);
    }
    for (let i = 0; i < 16; i++) B[i] = (B[i] + x[i]) | 0;
  }

  function blockMix(B, Y, X, x) {
    // B: 32*r words. Output written back to B.
    const words = 32 * R;
    X.set(B.subarray(words - 16, words));
    for (let i = 0; i < 2 * R; i++) {
      for (let j = 0; j < 16; j++) X[j] ^= B[i * 16 + j];
      salsa8(X, x);
      Y.set(X, i * 16);
    }
    for (let i = 0; i < R; i++) B.set(Y.subarray(i * 32, i * 32 + 16), i * 16);
    for (let i = 0; i < R; i++) B.set(Y.subarray(i * 32 + 16, i * 32 + 32), (i + R) * 16);
  }

  async function scrypt(password, salt) {
    const pass = new TextEncoder().encode(password);
    const words = 32 * R;
    const Bbytes = await pbkdf2(pass, salt, 128 * R * P);
    const B = new Uint32Array(words);
    const dv = new DataView(Bbytes.buffer);
    for (let i = 0; i < words; i++) B[i] = dv.getUint32(i * 4, true);
    const V = new Uint32Array(words * N), Y = new Uint32Array(words), X = new Uint32Array(16), x = new Uint32Array(16);
    for (let i = 0; i < N; i++) { V.set(B, i * words); blockMix(B, Y, X, x); }
    for (let i = 0; i < N; i++) {
      const j = B[words - 16] & (N - 1);
      const off = j * words;
      for (let k = 0; k < words; k++) B[k] ^= V[off + k];
      blockMix(B, Y, X, x);
    }
    const out = new Uint8Array(128 * R);
    const odv = new DataView(out.buffer);
    for (let i = 0; i < words; i++) odv.setUint32(i * 4, B[i], true);
    return pbkdf2(pass, out, DKLEN);
  }

  const b64 = {
    enc(bytes) { let s = ''; const c = 0x8000; for (let i = 0; i < bytes.length; i += c) s += String.fromCharCode.apply(null, bytes.subarray(i, i + c)); return btoa(s); },
    dec(str) { const s = atob(String(str)); const o = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) o[i] = s.charCodeAt(i); return o; },
  };

  async function aesKey(raw) { return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']); }

  /* Formato v2 (come core.py): archivio cifrato con una chiave casuale di 32 byte,
     custodita due volte: keys.user (password normale, si rifà quando la cambi) e
     keys.admin (password universale, scelta una volta e mai cambiata). I file v1
     (una sola password, export vecchi) si aprono ancora. */
  const AAD2 = new TextEncoder().encode('MyDigitalHub-v2');
  const AAD_KEY = new TextEncoder().encode('MyDigitalHub-key');
  const BAD_FILE = 'Questo file non è un archivio My Digital Hub valido.';
  const BAD_HEAD = 'Intestazione cifrata non valida.';
  const BAD_PWD = 'Password errata o archivio non leggibile.';
  const rnd = n => crypto.getRandomValues(new Uint8Array(n));
  const dec = s => { try { return b64.dec(s); } catch (e) { throw Error(BAD_HEAD); } };

  async function wrap(dk, password) {
    if (!password) throw Error('La password non può essere vuota.');
    const salt = rnd(16), nonce = rnd(12);
    const kek = await aesKey(await scrypt(password, salt));
    const w = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: AAD_KEY }, kek, dk));
    return { salt: b64.enc(salt), nonce: b64.enc(nonce), key: b64.enc(w) };
  }
  /** Chiave dati se la password apre questo slot, altrimenti null. */
  async function unwrap(slot, password) {
    if (!slot || typeof slot !== 'object') return null;
    const salt = dec(slot.salt), nonce = dec(slot.nonce), w = dec(slot.key);
    if (salt.length !== 16 || nonce.length !== 12) throw Error(BAD_HEAD);
    try {
      const kek = await aesKey(await scrypt(password, salt));
      const dk = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce, additionalData: AAD_KEY }, kek, w));
      return dk.length === 32 ? dk : null;
    } catch (e) { return null; }
  }
  async function newKeyring(password, admin) {
    const dk = rnd(32);
    return { dk, user: await wrap(dk, password), admin: admin ? await wrap(dk, admin) : null };
  }

  /** Apre un file .mdh (v1 o v2) -> {vault, keyring, viaAdmin}. */
  async function open(text, password) {
    let rec;
    try { rec = JSON.parse(text); } catch (e) { throw Error(BAD_FILE); }
    if (!rec || typeof rec !== 'object' || !rec.nonce || !rec.ciphertext) throw Error(BAD_FILE);
    const nonce = dec(rec.nonce), ct = dec(rec.ciphertext);
    if (nonce.length !== 12 || ct.length < 16) throw Error(BAD_HEAD);
    let plain, keyring, viaAdmin = false;
    if (rec.version === 2) {
      const keys = rec.keys || {};
      let dk = await unwrap(keys.user, password);
      if (!dk) { dk = await unwrap(keys.admin, password); viaAdmin = !!dk; }
      if (!dk) throw Error(BAD_PWD);
      try { plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce, additionalData: AAD2 }, await aesKey(dk), ct); }
      catch (e) { throw Error(BAD_PWD); }
      keyring = { dk, user: keys.user, admin: keys.admin || null };
    } else {
      if (!rec.salt) throw Error(BAD_FILE);
      const salt = dec(rec.salt); if (salt.length !== 16) throw Error(BAD_HEAD);
      try { plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce, additionalData: AAD }, await aesKey(await scrypt(password, salt)), ct); }
      catch (e) { throw Error(BAD_PWD); }
      keyring = await newKeyring(password, null);   // file vecchio: ancora senza password universale
    }
    const vault = JSON.parse(new TextDecoder().decode(plain));
    if (!vault || typeof vault !== 'object') throw Error('Contenuto archivio non valido.');
    return { vault, keyring, viaAdmin };
  }

  /** true se la password è quella normale o quella universale di questo keyring. */
  async function opens(keyring, password) {
    for (const s of ['user', 'admin']) {
      const dk = await unwrap(keyring[s], password);
      if (dk && dk.every((b, i) => b === keyring.dk[i])) return true;
    }
    return false;
  }

  /** Cifra con la chiave dati; nonce nuovo a ogni salvataggio (veloce: niente scrypt). */
  async function seal(vault, keyring) {
    const nonce = rnd(12);
    const plain = new TextEncoder().encode(JSON.stringify(vault));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: AAD2 }, await aesKey(keyring.dk), plain));
    const keys = { user: keyring.user }; if (keyring.admin) keys.admin = keyring.admin;
    return JSON.stringify({ version: 2, algorithm: 'AES-256-GCM', kdf: 'scrypt', nonce: b64.enc(nonce), ciphertext: b64.enc(ct), keys });
  }

  async function sha256hex(bytes) {
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return [...h].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  return { open, seal, wrap, opens, newKeyring, scrypt, b64, sha256hex };
})();
