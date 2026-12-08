/*
 * Clicky Clippy - logic.js
 * Pure pattern library + drum mapping + event builders. No DOM, no LUNA.
 * Exposed as globalThis.ClickyClippy so main.js can wire it to LUNA and the UI,
 * and so the tests can run it against plain data.
 *
 * Drum patterns are authored once in semantic voices (kick, snare, chh ...) and
 * resolved to MIDI notes per kit map at audition/place time, so the same groove
 * works on GM, Superior Drummer 3, GGD or Addictive Drums.
 *
 * Melodic patterns (bass, synth) carry absolute MIDI notes built around C, and a
 * transpose offset is applied at use time.
 */
(function () {
  'use strict';

  // ---- Drum voice -> MIDI note, per kit map ----------------------------------
  // Core voices (kick, snare, closed/open hat, ride, crash, toms) follow the
  // General MIDI percussion map, which Superior Drummer 3, GGD and Addictive
  // Drums 2 all accept on their GM-compatible inputs. The small per-kit deltas
  // are the ones that actually differ in those products' default maps.
  var GM = {
    kick: 36, snare: 38, rim: 37, clap: 39,
    chh: 42, phh: 44, ohh: 46,
    ride: 51, bell: 53, crash: 49, china: 52, splash: 55,
    tom1: 48, tom2: 45, tom3: 41, floortom: 43,
    cowbell: 56, tamb: 54, shaker: 70, clave: 75
  };
  function withDelta(base, delta) {
    var m = {}, k;
    for (k in base) if (Object.prototype.hasOwnProperty.call(base, k)) m[k] = base[k];
    for (k in delta) if (Object.prototype.hasOwnProperty.call(delta, k)) m[k] = delta[k];
    return m;
  }
  var DRUM_MAPS = {
    GM: GM,
    // Superior Drummer 3 reads GM for the core kit; pedal hat and china differ.
    SD3: withDelta(GM, { phh: 21, china: 52, splash: 55, ride: 51, bell: 53 }),
    // GetGood Drums (GGD) presets follow GM for the essentials; china/stack higher.
    GGD: withDelta(GM, { china: 52, splash: 55, ride: 51, floortom: 43, tom3: 41 }),
    // Addictive Drums 2 GM-ish; its closed/open hats and ride sit on the GM notes,
    // toms are commonly 47/45/43/41 top to bottom.
    AD2: withDelta(GM, { tom1: 47, tom2: 45, floortom: 43, tom3: 41, phh: 44 })
  };
  var MAP_NAMES = ['GM', 'SD3', 'GGD', 'AD2'];
  var MAP_LABELS = { GM: 'General MIDI', SD3: 'Superior Drummer 3', GGD: 'GetGood Drums', AD2: 'Addictive Drums 2' };

  // Row order and labels for the drum grid (top to bottom).
  var DRUM_ROWS = ['crash', 'china', 'ride', 'ohh', 'phh', 'chh', 'tom1', 'tom2', 'floortom', 'tom3', 'clap', 'snare', 'rim', 'kick', 'cowbell', 'tamb', 'shaker', 'clave'];
  var VOICE_LABEL = {
    kick: 'Kick', snare: 'Snare', rim: 'Rim', clap: 'Clap',
    chh: 'Closed Hat', phh: 'Pedal Hat', ohh: 'Open Hat',
    ride: 'Ride', bell: 'Ride Bell', crash: 'Crash', china: 'China', splash: 'Splash',
    tom1: 'Tom 1', tom2: 'Tom 2', tom3: 'Tom 3', floortom: 'Floor Tom',
    cowbell: 'Cowbell', tamb: 'Tambourine', shaker: 'Shaker', clave: 'Clave'
  };

  // Velocity tokens in a row string.
  var VEL = { X: 118, x: 95, o: 55 }; // accent / normal / ghost. '.' or '-' = rest.

  // ---- Pattern helpers -------------------------------------------------------
  // A drum row is a string, one char per step: X accent, x hit, o ghost, . rest.
  function parseRow(str) {
    var hits = [], i, c;
    for (i = 0; i < str.length; i++) {
      c = str.charAt(i);
      if (c === 'X' || c === 'x' || c === 'o') hits.push({ step: i, vel: VEL[c] });
    }
    return hits;
  }

  // Note name -> MIDI (C-1 = 0, so C3 = 48, C4 = 60). Used only for authoring bass/synth roots.
  function midi(name) {
    var m = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(name);
    if (!m) return typeof name === 'number' ? name : 60;
    var base = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[m[1].toLowerCase()];
    if (m[2] === '#') base += 1; else if (m[2] === 'b') base -= 1;
    return base + (parseInt(m[3], 10) + 1) * 12;
  }

  // ---- The library -----------------------------------------------------------
  // res = steps per bar (16 = sixteenths). bars = length. kind: 'drum' | 'mono' | 'poly'.
  // drum: rows {voice: rowString}.  mono/poly: notes [[midi, step, lenSteps, vel], ...] around C.
  var C1 = 24, C2 = 36, C3 = 48; // bass roots.  synths use C3/C4.
  function P(o) { if (o.res == null) o.res = 16; if (o.bars == null) o.bars = 1; return o; }

  var LIBRARY = [
    // ===== KICK PATTERNS =====================================================
    P({ id: 'kick_four', name: 'Four on the Floor', cat: 'kick', kind: 'drum', tags: 'house dance', rows: { kick: 'X...x...X...x...' } }),
    P({ id: 'kick_four_sync', name: '4-Floor + Push', cat: 'kick', kind: 'drum', tags: 'house', rows: { kick: 'X...x...X...x..x' } }),
    P({ id: 'kick_rock', name: 'Rock Basic', cat: 'kick', kind: 'drum', tags: 'rock', rows: { kick: 'x.......x.x.....' } }),
    P({ id: 'kick_boombap', name: 'Boom Bap Kick', cat: 'kick', kind: 'drum', tags: 'hiphop', rows: { kick: 'x.....x...x.....' } }),
    P({ id: 'kick_trap', name: 'Trap Kick', cat: 'kick', kind: 'drum', tags: 'trap 808', rows: { kick: 'x.....x..x....x.' } }),
    P({ id: 'kick_dnb', name: 'DnB Kick', cat: 'kick', kind: 'drum', tags: 'dnb', rows: { kick: 'x.........x.....' } }),
    P({ id: 'kick_half', name: 'Half-Time Kick', cat: 'kick', kind: 'drum', tags: 'halftime', rows: { kick: 'x...............' } }),
    P({ id: 'kick_funk', name: 'Funk Sixteenths', cat: 'kick', kind: 'drum', tags: 'funk', rows: { kick: 'x..x..x...x.x...' } }),
    P({ id: 'kick_offbeat', name: 'Offbeat Kick', cat: 'kick', kind: 'drum', tags: 'reggae dub', rows: { kick: '....x.......x...' } }),
    P({ id: 'kick_double', name: 'Driving Doubles', cat: 'kick', kind: 'drum', tags: 'metal rock', rows: { kick: 'x.x.....x.x.....' } }),

    // ===== HI-HAT / CYMBAL PATTERNS ==========================================
    P({ id: 'hat_8', name: 'Straight Eighths', cat: 'hats', kind: 'drum', tags: 'rock pop', rows: { chh: 'x.x.x.x.x.x.x.x.' } }),
    P({ id: 'hat_16', name: 'Straight Sixteenths', cat: 'hats', kind: 'drum', tags: 'funk', rows: { chh: 'xxxxxxxxxxxxxxxx' } }),
    P({ id: 'hat_8_accent', name: 'Eighths w/ Accents', cat: 'hats', kind: 'drum', tags: 'pop', rows: { chh: 'X.x.X.x.X.x.X.x.' } }),
    P({ id: 'hat_offbeat', name: 'Offbeat Hats', cat: 'hats', kind: 'drum', tags: 'house', rows: { ohh: '..x...x...x...x.' } }),
    P({ id: 'hat_openclose', name: 'Open / Close', cat: 'hats', kind: 'drum', tags: 'house disco', rows: { chh: 'x.x.x.x.x.x.x.x.', ohh: '..x...x...x...x.' } }),
    P({ id: 'hat_trap_roll', name: 'Trap Rolls', cat: 'hats', kind: 'drum', tags: 'trap', rows: { chh: 'x.x.x.xxx.x.xxxx' } }),
    P({ id: 'hat_shaker16', name: 'Shaker Sixteenths', cat: 'hats', kind: 'drum', tags: 'pop organic', rows: { shaker: 'xoxoxoxoxoxoxoxo' } }),
    P({ id: 'hat_ride', name: 'Ride Eighths', cat: 'hats', kind: 'drum', tags: 'jazz rock', rows: { ride: 'x.x.x.x.x.x.x.x.' } }),
    P({ id: 'hat_tamb', name: 'Backbeat Tambourine', cat: 'hats', kind: 'drum', tags: 'pop', rows: { tamb: '....x.......x...' } }),
    P({ id: 'hat_broken', name: 'Broken Hats', cat: 'hats', kind: 'drum', tags: 'uk garage', rows: { chh: 'x.xx.x.xx.x.x.xx' } }),

    // ===== FULL GROOVES ======================================================
    P({ id: 'grv_rock', name: 'Rock Straight', cat: 'grooves', kind: 'drum', tags: 'rock', rows: {
      chh: 'x.x.x.x.x.x.x.x.', snare: '....X.......X...', kick: 'x.......x.x.....' } }),
    P({ id: 'grv_pop', name: 'Pop Backbeat', cat: 'grooves', kind: 'drum', tags: 'pop', rows: {
      chh: 'x.x.x.x.x.x.x.x.', snare: '....X.......X...', kick: 'x.....x.x.......' } }),
    P({ id: 'grv_funk', name: 'Funk Sixteenths', cat: 'grooves', kind: 'drum', tags: 'funk', rows: {
      chh: 'xxxxxxxxxxxxxxxx', snare: '....X..o..o.X..o', kick: 'x..x..x...x.x...' } }),
    P({ id: 'grv_halfshuffle', name: 'Half-Time Shuffle', cat: 'grooves', kind: 'drum', tags: 'purdie shuffle', rows: {
      chh: 'x.oxx.oxx.oxx.ox', snare: 'o..oX..oo..oX..o', kick: 'x.....x...x.....' } }),
    P({ id: 'grv_boombap', name: 'Boom Bap', cat: 'grooves', kind: 'drum', tags: 'hiphop', rows: {
      chh: 'x.x.x.x.x.x.x.x.', snare: '....X.......X...', kick: 'x.....x...x....x' } }),
    P({ id: 'grv_trap', name: 'Trap', cat: 'grooves', kind: 'drum', tags: 'trap', rows: {
      chh: 'x.x.x.xxx.x.xxxx', snare: '........X.......', kick: 'x.....x..x....x.' } }),
    P({ id: 'grv_house', name: 'Classic House', cat: 'grooves', kind: 'drum', tags: 'house', rows: {
      kick: 'X...x...X...x...', ohh: '..x...x...x...x.', clap: '....x.......x...' } }),
    P({ id: 'grv_dnb', name: 'Drum & Bass', cat: 'grooves', kind: 'drum', tags: 'dnb amen', rows: {
      chh: 'x.x.x.x.x.x.x.x.', snare: '....X.....o.X...', kick: 'x.........x.....' } }),
    P({ id: 'grv_fourfloor', name: 'Four-Floor Pop', cat: 'grooves', kind: 'drum', tags: 'dance pop', rows: {
      kick: 'X...X...X...X...', chh: '..x...x...x...x.', snare: '....X.......X...' } }),
    P({ id: 'grv_breakbeat', name: 'Breakbeat', cat: 'grooves', kind: 'drum', tags: 'breaks', rows: {
      chh: 'x.x.x.x.x.x.x.x.', snare: '....X..o.o..X.o.', kick: 'x..x....x.x.....' } }),
    P({ id: 'grv_linear', name: 'Linear Groove', cat: 'grooves', kind: 'drum', tags: 'funk linear', rows: {
      chh: 'x.x...x.x.x...x.', snare: '...x.....x....o.', kick: 'x.....x.....x...' } }),
    P({ id: 'grv_onedrop', name: 'Reggae One Drop', cat: 'grooves', kind: 'drum', tags: 'reggae', rows: {
      chh: 'x.x.x.x.x.x.x.x.', snare: '........X.......', kick: '........x.......' } }),
    P({ id: 'grv_bossa', name: 'Bossa Nova', cat: 'grooves', kind: 'drum', tags: 'latin', rows: {
      ride: 'x.x.x.x.x.x.x.x.', rim: 'x..x..x.x..x..x.', kick: 'x..x..x.x..x..x.' } }),
    P({ id: 'grv_metal', name: 'Metal Driving', cat: 'grooves', kind: 'drum', tags: 'metal', rows: {
      chh: 'xxxxxxxxxxxxxxxx', snare: '....X.......X...', kick: 'x.x.x.x.x.x.x.x.' } }),
    P({ id: 'grv_sixeight', name: '6/8 Groove', cat: 'grooves', kind: 'drum', res: 12, tags: '6/8 ballad', rows: {
      chh: 'x.xx.xx.xx.x', snare: '...X.....X..', kick: 'x.....x.....' } }),

    // ===== BASS ==============================================================
    P({ id: 'bass_root8', name: 'Root Eighths', cat: 'bass', kind: 'mono', tags: 'rock pop', root: 'C2',
      notes: [[C2, 0, 2, 100], [C2, 2, 2, 100], [C2, 4, 2, 100], [C2, 6, 2, 100], [C2, 8, 2, 100], [C2, 10, 2, 100], [C2, 12, 2, 100], [C2, 14, 2, 100]] }),
    P({ id: 'bass_octave', name: 'Octave Pop', cat: 'bass', kind: 'mono', tags: 'disco funk', root: 'C2',
      notes: [[C2, 0, 2, 110], [C2 + 12, 2, 2, 90], [C2, 4, 2, 110], [C2 + 12, 6, 2, 90], [C2, 8, 2, 110], [C2 + 12, 10, 2, 90], [C2, 12, 2, 110], [C2 + 12, 14, 2, 90]] }),
    P({ id: 'bass_offbeat', name: 'Offbeat Reggae', cat: 'bass', kind: 'mono', tags: 'reggae dub', root: 'C2',
      notes: [[C2, 2, 2, 105], [C2 + 5, 6, 2, 105], [C2, 10, 2, 105], [C2 + 3, 14, 2, 105]] }),
    P({ id: 'bass_funk', name: 'Funk Sixteenths', cat: 'bass', kind: 'mono', tags: 'funk slap', root: 'C2',
      notes: [[C2, 0, 1, 115], [C2, 3, 1, 70], [C2 + 12, 4, 1, 95], [C2, 6, 1, 70], [C2 + 7, 8, 1, 105], [C2, 11, 1, 70], [C2 + 10, 12, 1, 95], [C2 + 12, 14, 2, 100]] }),
    P({ id: 'bass_house', name: 'House Bassline', cat: 'bass', kind: 'mono', tags: 'house', root: 'C2',
      notes: [[C2, 2, 1, 100], [C2, 3, 1, 100], [C2, 6, 1, 100], [C2 + 10, 7, 1, 100], [C2, 10, 1, 100], [C2, 11, 1, 100], [C2 + 7, 14, 1, 100], [C2 + 10, 15, 1, 100]] }),
    P({ id: 'bass_walk', name: 'Walking-ish', cat: 'bass', kind: 'mono', tags: 'jazz blues', root: 'C2',
      notes: [[C2, 0, 4, 100], [C2 + 4, 4, 4, 100], [C2 + 7, 8, 4, 100], [C2 + 9, 12, 4, 100]] }),
    P({ id: 'bass_synthwave', name: 'Synthwave Driver', cat: 'bass', kind: 'mono', tags: 'synthwave 80s', root: 'C2',
      notes: [[C2, 0, 1, 105], [C2, 2, 1, 105], [C2, 4, 1, 105], [C2, 6, 1, 105], [C2, 8, 1, 105], [C2, 10, 1, 105], [C2, 12, 1, 105], [C2, 14, 1, 105]] }),
    P({ id: 'bass_dnb', name: 'DnB Reese Stabs', cat: 'bass', kind: 'mono', tags: 'dnb', root: 'C1',
      notes: [[C1, 0, 6, 110], [C1, 8, 2, 90], [C1 + 3, 11, 5, 110]] }),

    // ===== SYNTH / ARP =======================================================
    P({ id: 'syn_arp_up', name: 'Arp Up', cat: 'synth', kind: 'mono', tags: 'arp', root: 'C3',
      notes: [[C3, 0, 1, 100], [C3 + 4, 2, 1, 100], [C3 + 7, 4, 1, 100], [C3 + 12, 6, 1, 100], [C3 + 7, 8, 1, 100], [C3 + 12, 10, 1, 100], [C3 + 16, 12, 1, 100], [C3 + 19, 14, 1, 100]] }),
    P({ id: 'syn_arp_updown', name: 'Arp Up-Down', cat: 'synth', kind: 'mono', tags: 'arp', root: 'C3',
      notes: [[C3, 0, 1, 100], [C3 + 4, 2, 1, 100], [C3 + 7, 4, 1, 100], [C3 + 12, 6, 1, 100], [C3 + 7, 8, 1, 100], [C3 + 4, 10, 1, 100], [C3, 12, 1, 100], [C3 + 4, 14, 1, 100]] }),
    P({ id: 'syn_trance_gate', name: 'Trance Gate', cat: 'synth', kind: 'poly', tags: 'trance', root: 'C3',
      notes: [[C3, 0, 1, 100], [C3 + 7, 0, 1, 100], [C3 + 12, 0, 1, 100], [C3, 4, 1, 100], [C3 + 7, 4, 1, 100], [C3 + 12, 4, 1, 100], [C3, 6, 1, 100], [C3 + 7, 6, 1, 100], [C3, 10, 1, 100], [C3 + 7, 10, 1, 100], [C3 + 12, 10, 1, 100], [C3, 14, 1, 100], [C3 + 7, 14, 1, 100]] }),
    P({ id: 'syn_pluck16', name: 'Pluck Sixteenths', cat: 'synth', kind: 'mono', tags: 'edm pluck', root: 'C3',
      notes: [[C3, 0, 1, 100], [C3 + 7, 1, 1, 90], [C3 + 12, 2, 1, 100], [C3 + 7, 3, 1, 90], [C3 + 10, 4, 1, 100], [C3 + 7, 5, 1, 90], [C3 + 12, 6, 1, 100], [C3 + 15, 7, 1, 90], [C3 + 12, 8, 1, 100], [C3 + 7, 9, 1, 90], [C3 + 5, 10, 1, 100], [C3 + 7, 11, 1, 90], [C3, 12, 1, 100], [C3 + 7, 13, 1, 90], [C3 + 12, 14, 1, 100], [C3 + 7, 15, 1, 90]] }),
    P({ id: 'syn_stabs', name: 'Chord Stabs', cat: 'synth', kind: 'poly', tags: 'house stabs', root: 'C3',
      notes: [[C3, 2, 1, 105], [C3 + 3, 2, 1, 105], [C3 + 7, 2, 1, 105], [C3, 6, 1, 105], [C3 + 3, 6, 1, 105], [C3 + 7, 6, 1, 105], [C3, 11, 1, 105], [C3 + 3, 11, 1, 105], [C3 + 7, 11, 1, 105]] }),
    P({ id: 'syn_octarp', name: 'Octave Arp', cat: 'synth', kind: 'mono', tags: 'arp', root: 'C3',
      notes: [[C3, 0, 1, 100], [C3 + 12, 2, 1, 100], [C3, 4, 1, 100], [C3 + 12, 6, 1, 100], [C3, 8, 1, 100], [C3 + 12, 10, 1, 100], [C3, 12, 1, 100], [C3 + 12, 14, 1, 100]] }),
    P({ id: 'syn_saw_offbeat', name: 'Offbeat Saw Stabs', cat: 'synth', kind: 'poly', tags: 'techno', root: 'C3',
      notes: [[C3, 2, 1, 100], [C3 + 7, 2, 1, 100], [C3, 6, 1, 100], [C3 + 7, 6, 1, 100], [C3, 10, 1, 100], [C3 + 7, 10, 1, 100], [C3, 14, 1, 100], [C3 + 7, 14, 1, 100]] }),
    P({ id: 'syn_pad', name: 'Pad Whole Notes', cat: 'synth', kind: 'poly', tags: 'pad ambient', root: 'C3',
      notes: [[C3, 0, 16, 80], [C3 + 4, 0, 16, 80], [C3 + 7, 0, 16, 80], [C3 + 11, 0, 16, 80]] })
  ];

  var CATEGORIES = [
    { id: 'fav', label: 'Favourites' },
    { id: 'kick', label: 'Kick' },
    { id: 'hats', label: 'Hi-hat' },
    { id: 'grooves', label: 'Full grooves' },
    { id: 'bass', label: 'Bass' },
    { id: 'synth', label: 'Synth / arp' }
  ];

  // ---- Event builders --------------------------------------------------------
  // Turn a pattern into timed events in steps: {midi, step, lenSteps, vel}.
  // opts: { map: 'GM'|'SD3'|'GGD'|'AD2', transpose: semitones (melodic only) }
  function patternEvents(pat, opts) {
    opts = opts || {};
    var out = [];
    if (pat.kind === 'drum') {
      var map = DRUM_MAPS[opts.map] || GM;
      var voice, hits, i;
      for (voice in pat.rows) {
        if (!Object.prototype.hasOwnProperty.call(pat.rows, voice)) continue;
        var note = map[voice];
        if (note == null) note = GM[voice];
        if (note == null) continue;
        hits = parseRow(pat.rows[voice]);
        for (i = 0; i < hits.length; i++) {
          out.push({ midi: note, step: hits[i].step, lenSteps: 1, vel: hits[i].vel });
        }
      }
    } else {
      var tr = opts.transpose || 0, n;
      for (n = 0; n < pat.notes.length; n++) {
        var e = pat.notes[n];
        out.push({ midi: e[0] + tr, step: e[1], lenSteps: e[2], vel: e[3] == null ? 100 : e[3] });
      }
    }
    out.sort(function (a, b) { return a.step - b.step; });
    return out;
  }

  // Render model for the mini-grid thumbnail.
  // Returns { cols, rows: [{ label, cells: [{on, vel}] }] } for drums,
  // or { cols, lo, hi, notes: [{step, len, midi, vel}] } for melodic (piano-roll).
  function gridModel(pat) {
    var cols = pat.res * pat.bars;
    if (pat.kind === 'drum') {
      var used = DRUM_ROWS.filter(function (v) { return pat.rows[v]; });
      var rows = used.map(function (v) {
        var hits = parseRow(pat.rows[v]);
        var cells = [];
        for (var c = 0; c < cols; c++) cells.push({ on: false, vel: 0 });
        hits.forEach(function (h) { if (h.step < cols) cells[h.step] = { on: true, vel: h.vel }; });
        return { voice: v, label: VOICE_LABEL[v] || v, cells: cells };
      });
      return { kind: 'drum', cols: cols, rows: rows };
    }
    var lo = 127, hi = 0;
    pat.notes.forEach(function (e) { if (e[0] < lo) lo = e[0]; if (e[0] > hi) hi = e[0]; });
    if (hi < lo) { lo = 60; hi = 72; }
    if (hi - lo < 11) { var pad = Math.ceil((11 - (hi - lo)) / 2); lo -= pad; hi += pad; }
    return {
      kind: 'mel', cols: cols, lo: lo, hi: hi,
      notes: pat.notes.map(function (e) { return { step: e[1], len: e[2], midi: e[0], vel: e[3] == null ? 100 : e[3] }; })
    };
  }

  function byId(id) { for (var i = 0; i < LIBRARY.length; i++) if (LIBRARY[i].id === id) return LIBRARY[i]; return null; }
  function inCategory(cat) { return LIBRARY.filter(function (p) { return p.cat === cat; }); }

  // ---- imported packs ----
  // Imported patterns carry tick-based events: { s, e, v, voice?|note? } in the file's ppq.
  function addPatterns(arr) { arr.forEach(function (p) { if (!byId(p.id)) LIBRARY.push(p); }); }
  function removeLibraryByName(name) {
    for (var i = LIBRARY.length - 1; i >= 0; i--) if (LIBRARY[i].lib === name) LIBRARY.splice(i, 1);
    for (var j = CATEGORIES.length - 1; j >= 0; j--) { var c = CATEGORIES[j]; if (c.lib === name || (c.header && c.label === name)) CATEGORIES.splice(j, 1); }
  }
  function renameLibraryByName(oldName, newName) {
    for (var i = 0; i < LIBRARY.length; i++) if (LIBRARY[i].lib === oldName) LIBRARY[i].lib = newName;
    for (var j = 0; j < CATEGORIES.length; j++) { var c = CATEGORIES[j]; if (c.header && c.label === oldName) c.label = newName; else if (c.lib === oldName) c.lib = newName; }
  }
  function addCategories(arr) {
    arr.forEach(function (c) {
      if (c.lib && !CATEGORIES.some(function (x) { return x.header && x.label === c.lib; })) {
        CATEGORIES.push({ header: true, label: c.lib });
      }
      if (!CATEGORIES.some(function (x) { return x.id === c.id; })) CATEGORIES.push({ id: c.id, label: c.label, lib: c.lib });
    });
  }

  // ---- unified tick model (authored grid OR imported events) ----
  // Returns { events: [{midi, startTick, stopTick, vel}], ppq, lengthTicks }.
  function tickEvents(pat, opts) {
    opts = opts || {};
    if (pat.events) {
      var map = DRUM_MAPS[opts.map] || GM;
      var tr = pat.kind === 'drum' ? 0 : (opts.transpose || 0);
      var out = pat.events.map(function (e) {
        var m;
        if (e.voice != null) { m = map[e.voice]; if (m == null) m = GM[e.voice]; if (m == null) m = (e.note != null ? e.note : 38); }
        else m = e.note;
        return { midi: m + tr, startTick: e.s, stopTick: e.e, vel: e.v };
      });
      return { events: out, ppq: pat.ppq || 480, lengthTicks: pat.length || (pat.bars * (pat.barTicks || 1920)) };
    }
    var ppq = 480, step = ppq / 4;
    var ev = patternEvents(pat, opts);
    var out2 = ev.map(function (e) { var s = e.step * step; return { midi: e.midi, startTick: s, stopTick: s + Math.max(1, e.lenSteps) * step, vel: e.vel }; });
    return { events: out2, ppq: ppq, lengthTicks: pat.res * pat.bars * step };
  }

  // Display model for the strip, for authored and imported alike.
  function stripModel(pat) {
    if (!pat.events) return gridModel(pat);
    var ppq = pat.ppq || 480, step = ppq / 4;
    var cols = Math.max(1, Math.round((pat.length || pat.bars * (pat.barTicks || 1920)) / step));
    if (pat.kind === 'drum') {
      var rowsMap = {};
      pat.events.forEach(function (e) {
        var k = e.voice != null ? e.voice : 'n' + e.note;
        if (!rowsMap[k]) {
          var cells = []; for (var c = 0; c < cols; c++) cells.push({ on: false, vel: 0 });
          rowsMap[k] = { voice: e.voice || null, note: e.note, cells: cells };
        }
        var ci = Math.round(e.s / step);
        if (ci >= 0 && ci < cols && e.v > rowsMap[k].cells[ci].vel) rowsMap[k].cells[ci] = { on: true, vel: e.v };
      });
      var keys = Object.keys(rowsMap).sort(function (a, b) {
        var ra = rowsMap[a].voice ? DRUM_ROWS.indexOf(rowsMap[a].voice) : 99;
        var rb = rowsMap[b].voice ? DRUM_ROWS.indexOf(rowsMap[b].voice) : 99;
        return ra - rb;
      });
      return { kind: 'drum', cols: cols, rows: keys.map(function (k) { return rowsMap[k]; }) };
    }
    var lo = 127, hi = 0;
    pat.events.forEach(function (e) { var n = e.note != null ? e.note : 60; if (n < lo) lo = n; if (n > hi) hi = n; });
    if (hi < lo) { lo = 60; hi = 72; }
    if (hi - lo < 11) { var pad = Math.ceil((11 - (hi - lo)) / 2); lo -= pad; hi += pad; }
    return {
      kind: 'mel', cols: cols, lo: lo, hi: hi,
      notes: pat.events.map(function (e) { return { step: e.s / step, len: Math.max((e.e - e.s) / step, 0.5), midi: (e.note != null ? e.note : 60), vel: e.v }; })
    };
  }

  globalThis.ClickyClippy = {
    LIBRARY: LIBRARY,
    CATEGORIES: CATEGORIES,
    DRUM_MAPS: DRUM_MAPS,
    MAP_NAMES: MAP_NAMES,
    MAP_LABELS: MAP_LABELS,
    DRUM_ROWS: DRUM_ROWS,
    VOICE_LABEL: VOICE_LABEL,
    patternEvents: patternEvents,
    gridModel: gridModel,
    stripModel: stripModel,
    tickEvents: tickEvents,
    addPatterns: addPatterns,
    addCategories: addCategories,
    removeLibraryByName: removeLibraryByName,
    renameLibraryByName: renameLibraryByName,
    parseRow: parseRow,
    midi: midi,
    byId: byId,
    inCategory: inCategory
  };
})();
