/*
 * Clicky Clippy - importer.js
 * Reads the user's OWN MIDI files (dragged in), parses them in the page, and turns
 * them into Clicky Clippy patterns grouped by folder. Nothing is bundled or shipped:
 * the files stay on the user's disk, and only the parsed note data is cached locally
 * (localStorage) so a dropped library persists across sessions.
 *
 * Standard MIDI File parser (format 0/1), enough for groove MIDI: note on/off,
 * tempo, time signature, running status.
 */
(function () {
  'use strict';
  if (!globalThis.ClickyClippy) return;
  var CC = globalThis.ClickyClippy;
  var CACHE_PREFIX = 'clickyclippy.lib.';

  // General MIDI percussion note -> semantic voice (so imported drums remap across kits).
  var GM2VOICE = {
    35: 'kick', 36: 'kick', 37: 'rim', 38: 'snare', 39: 'clap', 40: 'snare',
    42: 'chh', 44: 'phh', 46: 'ohh',
    49: 'crash', 57: 'crash', 55: 'splash', 52: 'china', 51: 'ride', 59: 'ride', 53: 'bell',
    48: 'tom1', 47: 'tom1', 45: 'tom2', 43: 'floortom', 41: 'tom3', 50: 'tom1',
    56: 'cowbell', 54: 'tamb', 70: 'shaker', 75: 'clave'
  };

  function slug(s) { return s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''); }
  function prettyFolder(s) {
    return s.replace(/\.(mid|midi)$/i, '').replace(/^\d+[_-]/, '').replace(/_/g, ' ')
      .replace(/\b(\d)-(\d)\b/g, '$1/$2').trim();
  }
  function prettyLib(s) { return s.replace(/_/g, ' ').replace(/\bMIDI\b/i, 'MIDI').trim(); }
  // Collapse messy library subfolders into a clean category.
  // Toontrack names folders like "S1099@FILLS" / "S085@PRE CHORUS"; group by the part
  // after the last '@' so every fill/solo/verse merges into one category.
  function titleCase(s) { return s.replace(/\w\S*/g, function (w) { return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(); }); }
  function categoryLabel(sub) {
    if (sub.indexOf('@') !== -1) {
      var t = sub.slice(sub.lastIndexOf('@') + 1).replace(/_/g, ' ').replace(/\b\d+\b/g, '').replace(/\s+/g, ' ').trim();
      return titleCase(t || sub);
    }
    return prettyFolder(sub); // "01_Grooves_4-4" -> "Grooves 4/4"
  }
  function niceName(fn) {
    return fn.replace(/\.(mid|midi)$/i, '').replace(/^\d+[_-]/, '').replace(/_\d+bpm$/i, '').replace(/_/g, ' ').trim();
  }

  // ---- SMF parser ----
  function parseSMF(buf) {
    var dv = new DataView(buf), p = 0;
    function u8() { return dv.getUint8(p++); }
    function u16() { var v = dv.getUint16(p); p += 2; return v; }
    function u32() { var v = dv.getUint32(p); p += 4; return v; }
    function tag() { var s = ''; for (var i = 0; i < 4; i++) s += String.fromCharCode(dv.getUint8(p++)); return s; }
    function varlen() { var v = 0, c; do { c = u8(); v = (v << 7) | (c & 0x7f); } while (c & 0x80); return v; }

    if (tag() !== 'MThd') throw new Error('not a MIDI file');
    u32(); u16(); var ntrks = u16(), div = u16();
    var ppq = (div & 0x8000) ? 480 : div; if (!ppq) ppq = 480;

    var tempo = null, num = 4, den = 4, maxStop = 0;
    var ons = {}, notes = [];
    function closeNote(n, tt) {
      var l = ons[n];
      if (l && l.length) { var e = l.shift(); var stop = Math.max(tt, e[0] + 1); notes.push([e[0], stop, n, e[1]]); if (stop > maxStop) maxStop = stop; }
    }

    for (var tr = 0; tr < ntrks; tr++) {
      if (p + 8 > dv.byteLength) break;
      if (tag() !== 'MTrk') { var skip = u32(); p += skip; continue; }
      var len = u32(), end = p + len, t = 0, status = 0;
      while (p < end) {
        t += varlen();
        var b = u8();
        if (b & 0x80) status = b; else p--; // running status
        var hi = status & 0xf0;
        if (status === 0xff) {
          var type = u8(), l2 = varlen();
          if (type === 0x51 && l2 === 3) { tempo = (u8() << 16) | (u8() << 8) | u8(); }
          else if (type === 0x58 && l2 >= 2) { num = u8(); den = 1 << u8(); p += (l2 - 2); }
          else p += l2;
        } else if (status === 0xf0 || status === 0xf7) { var l3 = varlen(); p += l3; }
        else if (hi === 0x90) { var n1 = u8(), v1 = u8(); if (v1 > 0) { (ons[n1] = ons[n1] || []).push([t, v1]); } else closeNote(n1, t); }
        else if (hi === 0x80) { var n2 = u8(); u8(); closeNote(n2, t); }
        else if (hi === 0xa0 || hi === 0xb0 || hi === 0xe0) { p += 2; }
        else if (hi === 0xc0 || hi === 0xd0) { p += 1; }
        else { p = end; } // unknown: bail this track
      }
    }
    // flush hanging note-ons
    for (var k in ons) { while (ons[k] && ons[k].length) { var e = ons[k].shift(); var st = e[0] + Math.floor(ppq / 8); notes.push([e[0], st, +k, e[1]]); if (st > maxStop) maxStop = st; } }
    notes.sort(function (a, b) { return a[0] - b[0]; });
    return { ppq: ppq, tempo: tempo, num: num, den: den, notes: notes, maxStop: maxStop };
  }

  function toPattern(fileName, libName, sub, parsed) {
    var ppq = parsed.ppq;
    var barTicks = Math.round(parsed.num * (4 / parsed.den) * ppq);
    var bars = Math.max(1, Math.ceil(parsed.maxStop / barTicks));
    var length = bars * barTicks;
    var isDrum = parsed.notes.length && parsed.notes.filter(function (n) { return GM2VOICE[n[2]] != null; }).length >= parsed.notes.length * 0.6;
    var events = parsed.notes.map(function (n) {
      var e = { s: n[0], e: n[1], v: n[3] };
      var voice = GM2VOICE[n[2]];
      if (isDrum && voice) e.voice = voice; else e.note = n[2];
      return e;
    });
    var bpm = parsed.tempo ? Math.round(60e6 / parsed.tempo) : null;
    var metre = parsed.num + '/' + parsed.den;
    return {
      id: slug(libName + '_' + sub + '_' + fileName),
      name: niceName(fileName), cat: slug(libName + '_' + sub), lib: prettyLib(libName),
      kind: isDrum ? 'drum' : 'mel', ppq: ppq, barTicks: barTicks, bars: bars,
      timesig: [parsed.num, parsed.den], bpm: bpm,
      tags: metre + (bpm ? ' ' + bpm + 'bpm' : ''), length: length, events: events
    };
  }

  // files: array of File (with webkitRelativePath) or {name, _rel, arrayBuffer()}.
  async function importMidiFiles(files) {
    var libs = {};
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      if (!/\.(mid|midi)$/i.test(f.name)) continue;
      var rel = f.webkitRelativePath || f._rel || f.name;
      var parts = rel.split('/').filter(Boolean);
      var libName = parts.length >= 2 ? parts[0] : 'Imported MIDI';
      var sub = parts.length >= 3 ? parts[parts.length - 2] : (parts.length >= 2 ? parts[0] : 'Imported');
      var buf;
      try { buf = await f.arrayBuffer(); } catch (e) { continue; }
      var parsed;
      try { parsed = parseSMF(buf); } catch (e) { continue; }
      if (!parsed.notes.length) continue;
      var pat = toPattern(f.name, libName, sub, parsed);
      var label = categoryLabel(sub);
      var catId = slug(libName + '_' + label);
      pat.cat = catId;
      var L = libs[libName] || (libs[libName] = { name: prettyLib(libName), categories: {}, patterns: [] });
      L.categories[catId] = { id: catId, label: label, lib: prettyLib(libName) };
      L.patterns.push(pat);
    }
    return Object.keys(libs).map(function (name) {
      var L = libs[name];
      return { key: slug(L.name), name: L.name, categories: Object.keys(L.categories).map(function (k) { return L.categories[k]; }), patterns: L.patterns };
    });
  }

  // Persist parsed libraries in IndexedDB (large capacity; a full SD3 dump far exceeds
  // localStorage's ~5MB). USER_LIBS tracks what's loaded this session so the manager
  // reflects reality even if a save fails.
  var USER_LIBS = {}; // key -> name
  var DB_NAME = 'clickyclippy', STORE = 'libs';
  function idbOpen() {
    return new Promise(function (res, rej) {
      if (!globalThis.indexedDB) return rej(new Error('no IndexedDB'));
      var r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = function () { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'key' }); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function idbPut(rec) { return idbOpen().then(function (db) { return new Promise(function (res, rej) { var tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).put(rec); tx.oncomplete = function () { res(true); }; tx.onerror = function () { rej(tx.error); }; }); }); }
  function idbAll() { return idbOpen().then(function (db) { return new Promise(function (res, rej) { var tx = db.transaction(STORE, 'readonly'); var q = tx.objectStore(STORE).getAll(); q.onsuccess = function () { res(q.result || []); }; q.onerror = function () { rej(q.error); }; }); }); }
  function idbDel(key) { return idbOpen().then(function (db) { return new Promise(function (res, rej) { var tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).delete(key); tx.oncomplete = function () { res(true); }; tx.onerror = function () { rej(tx.error); }; }); }); }

  async function addUserLibrary(lib) {
    USER_LIBS[lib.key] = lib.name;
    CC.addCategories(lib.categories);
    CC.addPatterns(lib.patterns);
    try { await idbPut({ key: lib.key, name: lib.name, categories: lib.categories, patterns: lib.patterns }); return { ok: true }; }
    catch (e) { return { ok: false, error: 'Loaded this session but could not be saved for next time (' + (e && e.message ? e.message : e) + ').' }; }
  }

  async function loadCachedLibraries() {
    var names = [];
    try {
      var recs = await idbAll();
      recs.forEach(function (r) { USER_LIBS[r.key] = r.name; CC.addCategories(r.categories); CC.addPatterns(r.patterns); names.push(r.name); });
    } catch (e) { }
    // migrate any libraries saved by the old localStorage build
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(CACHE_PREFIX) === 0) {
          var key = k.slice(CACHE_PREFIX.length);
          if (!USER_LIBS[key]) {
            var lib = JSON.parse(localStorage.getItem(k));
            USER_LIBS[key] = lib.name; CC.addCategories(lib.categories); CC.addPatterns(lib.patterns); names.push(lib.name);
            idbPut({ key: key, name: lib.name, categories: lib.categories, patterns: lib.patterns }).catch(function () { });
          }
          try { localStorage.removeItem(k); i--; } catch (e2) { }
        }
      }
    } catch (e) { }
    return names;
  }

  // Lists what's actually loaded this session, with live pattern counts.
  function listUserLibraries() {
    return Object.keys(USER_LIBS).map(function (key) { return { key: key, name: USER_LIBS[key] }; });
  }

  async function removeUserLibrary(key) {
    var name = USER_LIBS[key]; delete USER_LIBS[key];
    if (name && CC.removeLibraryByName) CC.removeLibraryByName(name);
    try { localStorage.removeItem(CACHE_PREFIX + key); } catch (e) { }
    try { await idbDel(key); } catch (e) { }
  }

  async function renameLibrary(key, newName) {
    var oldName = USER_LIBS[key]; if (!oldName || !newName || newName === oldName) return;
    if (CC.renameLibraryByName) CC.renameLibraryByName(oldName, newName);
    USER_LIBS[key] = newName;
    var cats = CC.CATEGORIES.filter(function (c) { return !c.header && c.lib === newName; });
    var pats = CC.LIBRARY.filter(function (p) { return p.lib === newName; });
    try { await idbPut({ key: key, name: newName, categories: cats, patterns: pats }); } catch (e) { }
  }

  CC.importMidiFiles = importMidiFiles;
  CC.addUserLibrary = addUserLibrary;
  CC.loadCachedLibraries = loadCachedLibraries;
  CC.listUserLibraries = listUserLibraries;
  CC.removeUserLibrary = removeUserLibrary;
  CC.renameLibrary = renameLibrary;
  CC.parseSMF = parseSMF; // exposed for tests
})();
