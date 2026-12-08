/*
 * Clicky Clippy - main.js
 * Wires the pattern library to LUNA: audition through the selected track at song
 * tempo, Place at the playhead, favourites, mapping and transpose, and the UI.
 *
 * One step in a pattern is a sixteenth note, so step ticks = TICKS_PER_BEAT / 4 and
 * a pattern of res steps spans res sixteenths (res 16 = one 4/4 bar, res 12 = a
 * 6/8 bar of three quarter beats).
 */
(function () {
  'use strict';
  var CC = globalThis.ClickyClippy;
  var $ = function (id) { return document.getElementById(id); };
  var FAV_KEY = 'clickyclippy.favourites';

  // ---- state ----
  var luna = null, session = null, sendMidi = null;
  var state = {
    cat: 'grooves',
    map: 'GM',
    transpose: 0,        // semitones for melodic patterns
    loop: true,
    snap: true,
    search: '',
    playingId: null,
    playingArr: false,
    arrCursor: 0, // 0..1 position of the timeline playhead
    favs: loadFavs(),
    arrangement: []   // [{ id, repeats }]
  };
  var timers = [];       // scheduled setTimeout ids for the current audition
  var activeNotes = [];  // [sid, tid, midi] currently sounding, for panic-off
  var rafId = null, playStartPerf = 0, playStartMs = 0, arrCache = null;

  var PREFS_KEY = 'clickyclippy.prefs';
  function loadPrefs() { try { return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'); } catch (e) { return {}; } }
  function savePrefs() { try { localStorage.setItem(PREFS_KEY, JSON.stringify({ map: state.map, transpose: state.transpose, loop: state.loop, snap: state.snap })); } catch (e) { } }
  var COLLAPSE_KEY = 'clickyclippy.collapsed';
  function loadCollapsed() { try { return JSON.parse(localStorage.getItem(COLLAPSE_KEY) || '{}'); } catch (e) { return {}; } }
  function saveCollapsed(o) { try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify(o)); } catch (e) { } }
  function loadFavs() { try { return JSON.parse(localStorage.getItem(FAV_KEY) || '[]'); } catch (e) { return []; } }
  function saveFavs() { try { localStorage.setItem(FAV_KEY, JSON.stringify(state.favs)); } catch (e) { } }
  function isFav(id) { return state.favs.indexOf(id) !== -1; }
  function toggleFav(id) {
    var i = state.favs.indexOf(id);
    if (i === -1) state.favs.push(id); else state.favs.splice(i, 1);
    saveFavs();
  }

  // ---- LUNA connection ----
  async function connect() {
    try {
      luna = await Luna.connect();
      if (Luna.bindShortcuts) Luna.bindShortcuts(luna);
      sendMidi = new Luna.SendMidi(luna);
      if (luna.sessions && luna.sessions.ready) await luna.sessions.ready();
      try { if (luna.sessions && luna.sessions.focused && luna.sessions.focused.onChange) luna.sessions.focused.onChange(bindSession); } catch (e) { }
      try { if (luna.sessions && luna.sessions.items && luna.sessions.items.onChange) luna.sessions.items.onChange(bindSession); } catch (e) { }
      await bindSession();
      status(session ? 'Ready. Select a track, then click a pattern to hear it.' : 'Open a session in LUNA to begin.');
    } catch (e) {
      status('Could not connect to LUNA: ' + (e && e.message ? e.message : e));
    }
  }

  var trackUnsub = null, transUnsub = null;
  // Grab the focused session and LOAD it (session.ready + musical.ready) before
  // reading focusedTrack, tempo, tracks or playlists. Without the load those read
  // empty, which is why "No track selected" shows even with a track selected.
  async function bindSession() {
    var next = null;
    try {
      if (luna.sessions && luna.sessions.current) next = luna.sessions.current();
      else if (luna.session) next = await luna.session();
    } catch (e) { }
    if (next === session) { refreshContext(); return; }
    if (trackUnsub) { try { trackUnsub(); } catch (e) { } trackUnsub = null; }
    if (transUnsub) { try { transUnsub(); } catch (e) { } transUnsub = null; }
    session = next || null;
    if (session) {
      try { if (session.ready) await session.ready(); } catch (e) { }
      try { if (session.musical && session.musical.ready) await session.musical.ready(); } catch (e) { }
      try { if (session.focusedTrack && session.focusedTrack.onChange) trackUnsub = session.focusedTrack.onChange(refreshContext); } catch (e) { }
      try { if (session.transport && session.transport.location && session.transport.location.onChange) transUnsub = session.transport.location.onChange(refreshContext); } catch (e) { }
    }
    refreshContext();
  }

  function focusedTrack() {
    if (!session) return null;
    try {
      var t = session.focusedTrack && session.focusedTrack.value;
      if (t) return t;
      if (session.visibleTracks && session.visibleTracks.value && session.visibleTracks.value[0]) return session.visibleTracks.value[0];
      if (session.tracks && session.tracks.items && session.tracks.items[0]) return session.tracks.items[0];
    } catch (e) { }
    return null;
  }

  function tempoBpm() {
    try {
      var loc = session.transport && session.transport.location && session.transport.location.value;
      if (loc && loc.tempo) return loc.tempo;
      var tl = session.musical && session.musical.timeline;
      if (tl && tl.tempoAt) return tl.tempoAt(playheadTick());
    } catch (e) { }
    return 120;
  }

  function playheadTick() {
    try {
      var loc = session.transport && session.transport.location && session.transport.location.value;
      if (loc && typeof loc.tick === 'number') return loc.tick;
    } catch (e) { }
    return 0;
  }

  // Snap a tick down to the start of its bar.
  function barStart(tick) {
    try {
      var tl = session.musical && session.musical.timeline;
      if (tl && tl.barBeat && tl.tickAt) {
        var bb = tl.barBeat(tick);
        return tl.tickAt({ bar: bb.bar });
      }
    } catch (e) { }
    return tick;
  }

  function refreshContext() {
    var t = focusedTrack();
    var name = t ? (t.name && t.name.value) || 'Track' : null;
    $('trackname').textContent = name || 'No track selected';
    $('tempo').textContent = session ? Math.round(tempoBpm()) + ' BPM' : '-- BPM';
    var ready = !!(session && t);
    document.body.classList.toggle('notrack', !ready);
  }

  // ---- timing ----
  function stepTicks() { return (Luna.TICKS_PER_BEAT || 480) / 4; } // a sixteenth
  function stepMs() { return (60000 / tempoBpm()) / 4; }

  // ---- audition ----
  function stopAudition(silent) {
    timers.forEach(function (id) { clearTimeout(id); });
    timers = [];
    // note-offs for anything still ringing
    var sid = session ? session.uid : null;
    activeNotes.forEach(function (n) { try { sendMidi.sendMidiNote(n[0], n[1], n[2], 0, false); } catch (e) { } });
    activeNotes = [];
    try { if (sendMidi.sendAllNotesOff) sendMidi.sendAllNotesOff(); } catch (e) { }
    var prev = state.playingId;
    state.playingId = null;
    state.playingArr = false;
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    updateArrPlayBtn();
    drawTimeline();
    if (!silent && prev) markPlaying();
  }
  function updateArrPlayBtn() {
    var b = $('arrplay'); if (!b) return;
    b.textContent = state.playingArr ? 'Stop' : 'Play';
    b.classList.toggle('on', state.playingArr);
  }

  function audition(pat) {
    if (state.playingId === pat.id) { stopAudition(); return; } // toggle off
    stopAudition(true);
    var t = focusedTrack();
    if (!session || !t) { status('Select a track with an instrument first.'); return; }
    var sid = session.uid, tid = t.id;
    var te = CC.tickEvents(pat, { map: state.map, transpose: state.transpose });
    state.playingId = pat.id;
    markPlaying();

    function fireLoop() {
      var msPerTick = (60000 / tempoBpm()) / te.ppq;
      te.events.forEach(function (e) {
        var onAt = e.startTick * msPerTick, offAt = e.stopTick * msPerTick;
        timers.push(setTimeout(function () {
          try { sendMidi.sendMidiNote(sid, tid, e.midi, e.vel, true); } catch (x) { }
          activeNotes.push([sid, tid, e.midi]);
        }, onAt));
        timers.push(setTimeout(function () {
          try { sendMidi.sendMidiNote(sid, tid, e.midi, 0, false); } catch (x) { }
          activeNotes = activeNotes.filter(function (n) { return n[2] !== e.midi; });
        }, offAt));
      });
      var loopMs = te.lengthTicks * msPerTick;
      if (state.loop) timers.push(setTimeout(fireLoop, loopMs));
      else timers.push(setTimeout(function () { state.playingId = null; markPlaying(); }, loopMs + 20));
    }
    fireLoop();
    status('Auditioning "' + pat.name + '" on ' + ((t.name && t.name.value) || 'the selected track') + '.');
  }

  // ---- place ----
  async function place(pat) {
    var t = focusedTrack();
    if (!session || !t) { status('Select a track first, then Place.'); return; }
    var plUid = t.playlistUid && t.playlistUid.value;
    var pl = plUid && session.playlists ? session.playlists.byId(plUid) : null;
    if (!pl || !pl.createNotes) { status('Could not find the track\'s playlist to place into.'); return; }
    var te = CC.tickEvents(pat, { map: state.map, transpose: state.transpose });
    var tpb = (Luna.TICKS_PER_BEAT || 480), factor = tpb / te.ppq;
    var base = state.snap ? barStart(playheadTick()) : playheadTick();
    var notes = te.events.map(function (e) {
      var s = base + Math.round(e.startTick * factor);
      return { pitch: e.midi, startTick: s, stopTick: s + Math.max(1, Math.round((e.stopTick - e.startTick) * factor)), velocity: e.vel };
    });
    try {
      await pl.createNotes(notes);
      status('Placed "' + pat.name + '" at the playhead on ' + ((t.name && t.name.value) || 'the track') + '.');
    } catch (e) {
      status('Place failed: ' + (e && e.message ? e.message : e));
    }
  }

  // ---- arrangement (chain of patterns placed as consecutive clips) ----
  function addToArr(pat) {
    state.arrangement.push({ id: pat.id, repeats: 1 });
    renderArrangement();
    status('Added "' + pat.name + '" to the arrangement.');
  }
  function arrTotalBars() {
    return state.arrangement.reduce(function (n, it) { var p = CC.byId(it.id); return n + (p ? p.bars * (it.repeats || 1) : 0); }, 0);
  }
  function renderArrangement() {
    var tray = $('arrtray'), chips = $('arrchips');
    tray.classList.toggle('show', state.arrangement.length > 0);
    var bars = arrTotalBars();
    $('arrbars').textContent = state.arrangement.length ? (state.arrangement.length + ' item' + (state.arrangement.length === 1 ? '' : 's') + ' | ' + bars + ' bar' + (bars === 1 ? '' : 's')) : '';
    chips.innerHTML = '';
    state.arrangement.forEach(function (it, i) {
      var pat = CC.byId(it.id); if (!pat) return;
      var chip = document.createElement('div'); chip.className = 'chip'; chip.draggable = true; chip.dataset.i = i;
      var nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = pat.name;
      var rep = document.createElement('span'); rep.className = 'rep';
      var minus = document.createElement('button'); minus.textContent = '−';
      var cnt = document.createElement('span'); cnt.textContent = '×' + (it.repeats || 1);
      var plus = document.createElement('button'); plus.textContent = '+';
      minus.onclick = function () { it.repeats = Math.max(1, (it.repeats || 1) - 1); renderArrangement(); };
      plus.onclick = function () { it.repeats = (it.repeats || 1) + 1; renderArrangement(); };
      rep.appendChild(minus); rep.appendChild(cnt); rep.appendChild(plus);
      var del = document.createElement('button'); del.className = 'del'; del.textContent = '×';
      del.onclick = function () { state.arrangement.splice(i, 1); renderArrangement(); };
      chip.appendChild(nm); chip.appendChild(rep); chip.appendChild(del);
      // drag reorder
      chip.addEventListener('dragstart', function (e) { e.dataTransfer.setData('text/plain', String(i)); });
      chip.addEventListener('dragover', function (e) { e.preventDefault(); chip.classList.add('dragover'); });
      chip.addEventListener('dragleave', function () { chip.classList.remove('dragover'); });
      chip.addEventListener('drop', function (e) {
        e.preventDefault(); chip.classList.remove('dragover');
        var from = parseInt(e.dataTransfer.getData('text/plain'), 10), to = i;
        if (isNaN(from) || from === to) return;
        var moved = state.arrangement.splice(from, 1)[0];
        state.arrangement.splice(to, 0, moved); renderArrangement();
      });
      chips.appendChild(chip);
    });
    drawTimeline();
  }
  // Flatten the arrangement into timed segments (ms) at the current tempo.
  function buildSegments() {
    var segs = [], totalMs = 0, bpm = tempoBpm();
    state.arrangement.forEach(function (it) {
      var pat = CC.byId(it.id); if (!pat) return;
      var te = CC.tickEvents(pat, { map: state.map, transpose: state.transpose });
      var msPerTick = (60000 / bpm) / te.ppq;
      var durMs = te.lengthTicks * msPerTick;
      for (var r = 0; r < (it.repeats || 1); r++) {
        segs.push({ name: pat.name, startMs: totalMs, durMs: durMs, te: te, msPerTick: msPerTick, first: r === 0 });
        totalMs += durMs;
      }
    });
    arrCache = { segs: segs, totalMs: totalMs };
    return arrCache;
  }

  var TL_COLORS = ['#f0533c', '#8fdca0', '#f0a03c', '#6aa9e0', '#c58ae0'];
  function drawTimeline(livePos) {
    var cv = $('arrtl'); if (!cv) return;
    var dpr = window.devicePixelRatio || 1, W = cv.clientWidth || 600, H = cv.clientHeight || 46;
    cv.width = W * dpr; cv.height = H * dpr; var g = cv.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, W, H);
    var m = buildSegments();
    if (!m.totalMs) { g.fillStyle = 'rgba(240,230,200,0.3)'; g.font = '12px sans-serif'; g.fillText('Add patterns with +, then play or drag the cursor', 10, H / 2 + 4); return; }
    m.segs.forEach(function (s, i) {
      var x = s.startMs / m.totalMs * W, w = Math.max(s.durMs / m.totalMs * W, 2), c = TL_COLORS[i % TL_COLORS.length];
      g.fillStyle = c; g.globalAlpha = 0.22; g.fillRect(x, 8, w - 1, H - 10); g.globalAlpha = 1;
      g.strokeStyle = c; g.strokeRect(x + 0.5, 8.5, w - 1, H - 11);
      g.fillStyle = 'rgba(240,230,200,0.92)'; g.font = '11px sans-serif';
      g.save(); g.beginPath(); g.rect(x, 8, w - 3, H - 10); g.clip(); g.fillText(s.name, x + 5, 23); g.restore();
    });
    var posMs = livePos != null ? livePos : state.arrCursor * m.totalMs;
    var px = Math.max(0, Math.min(W, posMs / m.totalMs * W));
    g.strokeStyle = '#f0e6c8'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(px, 0); g.lineTo(px, H); g.stroke();
    g.fillStyle = '#f0e6c8'; g.beginPath(); g.moveTo(px - 4, 0); g.lineTo(px + 4, 0); g.lineTo(px, 6); g.closePath(); g.fill();
  }

  function animate() {
    if (!state.playingArr) { rafId = null; return; }
    var m = arrCache || buildSegments();
    var pos = playStartMs + (performance.now() - playStartPerf);
    if (pos > m.totalMs) pos = m.totalMs;
    drawTimeline(pos);
    rafId = requestAnimationFrame(animate);
  }

  function tlScrub(e) {
    var cv = $('arrtl'); if (!cv) return;
    var rect = cv.getBoundingClientRect();
    var x = (e.clientX - rect.left) / rect.width; x = Math.max(0, Math.min(1, x));
    state.arrCursor = x;
    if (state.playingArr) { stopAudition(true); playArrangement(true); } else drawTimeline();
  }

  function playArrangement(keep) {
    if (state.playingArr && !keep) { stopAudition(); status('Stopped.'); return; }
    var t = focusedTrack();
    if (!session || !t) { status('Select a track with an instrument first.'); return; }
    if (!state.arrangement.length) { status('Arrangement is empty.'); return; }
    stopAudition(true);
    state.playingArr = true; updateArrPlayBtn();
    var sid = session.uid, tid = t.id;
    var m = buildSegments();
    var startMs = state.arrCursor * m.totalMs;
    var loopDur = Math.max(1, m.totalMs - startMs);
    var evs = [];
    m.segs.forEach(function (s) {
      s.te.events.forEach(function (e) {
        var onAbs = s.startMs + e.startTick * s.msPerTick, offAbs = s.startMs + e.stopTick * s.msPerTick;
        if (onAbs >= startMs - 1) evs.push({ on: onAbs - startMs, off: offAbs - startMs, midi: e.midi, vel: e.vel });
      });
    });
    function fireLoop() {
      playStartPerf = performance.now(); playStartMs = startMs;
      evs.forEach(function (e) {
        timers.push(setTimeout(function () { try { sendMidi.sendMidiNote(sid, tid, e.midi, e.vel, true); } catch (x) { } activeNotes.push([sid, tid, e.midi]); }, e.on));
        timers.push(setTimeout(function () { try { sendMidi.sendMidiNote(sid, tid, e.midi, 0, false); } catch (x) { } activeNotes = activeNotes.filter(function (n) { return n[2] !== e.midi; }); }, e.off));
      });
      timers.push(setTimeout(fireLoop, loopDur));
    }
    fireLoop();
    if (!rafId) rafId = requestAnimationFrame(animate);
    status('Playing arrangement...');
  }

  async function placeArrangement() {
    var t = focusedTrack();
    if (!session || !t) { status('Select a track first, then Place arrangement.'); return; }
    var plUid = t.playlistUid && t.playlistUid.value;
    var pl = plUid && session.playlists ? session.playlists.byId(plUid) : null;
    if (!pl || !pl.createNotes) { status('Could not find the track\'s playlist.'); return; }
    if (!state.arrangement.length) { status('Arrangement is empty.'); return; }
    var tpb = (Luna.TICKS_PER_BEAT || 480);
    var base = state.snap ? barStart(playheadTick()) : playheadTick();
    status('Placing arrangement...');
    var placed = 0;
    for (var i = 0; i < state.arrangement.length; i++) {
      var it = state.arrangement[i], pat = CC.byId(it.id); if (!pat) continue;
      var te = CC.tickEvents(pat, { map: state.map, transpose: state.transpose });
      var factor = tpb / te.ppq;
      for (var r = 0; r < (it.repeats || 1); r++) {
        var b = base;
        var notes = te.events.map(function (e) {
          var s = b + Math.round(e.startTick * factor);
          return { pitch: e.midi, startTick: s, stopTick: s + Math.max(1, Math.round((e.stopTick - e.startTick) * factor)), velocity: e.vel };
        });
        try { await pl.createNotes(notes); placed++; } catch (e) { status('Place failed at clip ' + (placed + 1) + ': ' + (e && e.message ? e.message : e)); return; }
        base += Math.round(te.lengthTicks * factor);
      }
    }
    status('Placed arrangement: ' + placed + ' clip' + (placed === 1 ? '' : 's') + ' across ' + arrTotalBars() + ' bars.');
  }

  // ---- rendering ----
  function visiblePatterns() {
    var list;
    if (state.cat === 'fav') list = CC.LIBRARY.filter(function (p) { return isFav(p.id); });
    else list = CC.inCategory(state.cat);
    var q = state.search.trim().toLowerCase();
    if (q) list = list.filter(function (p) {
      return (p.name + ' ' + (p.tags || '') + ' ' + p.cat).toLowerCase().indexOf(q) !== -1;
    });
    return list;
  }

  // Compact MIDI strip for a list row: short, dense, Superior-Drummer-ish.
  function drawStrip(canvas, pat) {
    var m = CC.stripModel(pat);
    var dpr = window.devicePixelRatio || 1;
    var W = canvas.clientWidth || 200, H = canvas.clientHeight || 30;
    canvas.width = W * dpr; canvas.height = H * dpr;
    var g = canvas.getContext('2d'); g.scale(dpr, dpr);
    g.clearRect(0, 0, W, H);
    var cols = m.cols, cw = W / cols;
    // faint beat shading every 4 steps (a beat)
    g.fillStyle = 'rgba(255,255,255,0.035)';
    for (var c = 0; c < cols; c += 8) g.fillRect(c * cw, 0, cw * 4, H);
    // bar/beat ticks
    g.strokeStyle = 'rgba(255,255,255,0.06)'; g.lineWidth = 1;
    for (c = 0; c <= cols; c += 4) { g.beginPath(); g.moveTo(c * cw, 0); g.lineTo(c * cw, H); g.stroke(); }

    if (m.kind === 'drum') {
      var rows = m.rows, n = Math.max(1, rows.length), rh = H / n;
      rows.forEach(function (row, ri) {
        var y = ri * rh;
        row.cells.forEach(function (cell, ci) {
          if (!cell.on) return;
          g.fillStyle = cell.vel >= 110 ? '#f0533c' : cell.vel >= 80 ? '#8fdca0' : 'rgba(143,220,160,0.45)';
          g.fillRect(ci * cw + 0.5, y + 0.8, Math.max(cw - 1, 1.4), Math.max(rh - 1.6, 1.4));
        });
      });
    } else {
      var span = m.hi - m.lo + 1, nh = H / span;
      m.notes.forEach(function (nn) {
        var y = H - (nn.midi - m.lo + 1) * nh;
        var x = nn.step * cw, w = Math.max(cw * nn.len - 0.5, 1.6);
        g.fillStyle = '#f0a03c';
        g.fillRect(x + 0.5, y + 0.5, w, Math.max(nh - 1, 1.4));
      });
    }
  }

  function render() {
    // rail
    var rail = $('railcats'); rail.innerHTML = '';
    var collapsed = loadCollapsed();

    function catButton(c) {
      var b = document.createElement('button');
      b.className = 'catbtn' + (c.id === state.cat ? ' on' : '');
      var count = c.id === 'fav' ? state.favs.length : CC.inCategory(c.id).length;
      b.innerHTML = '<span>' + c.label + '</span><span class="count">' + count + '</span>';
      b.onclick = function () { state.cat = c.id; render(); };
      return b;
    }
    function renderGroup(label, cats, defaultOpen) {
      if (!cats.length) return;
      var isOpen = collapsed[label] === undefined ? defaultOpen : !collapsed[label];
      var h = document.createElement('button');
      h.className = 'railgroup' + (isOpen ? ' open' : '');
      h.innerHTML = '<span class="tri">' + (isOpen ? '▾' : '▸') + '</span><span>' + label + '</span>';
      h.onclick = function () { collapsed[label] = isOpen; saveCollapsed(collapsed); render(); };
      rail.appendChild(h);
      if (isOpen) cats.forEach(function (c) { rail.appendChild(catButton(c)); });
    }

    // Split CATEGORIES into the base group and one section per library header.
    var base = { cats: [] }, sections = [], cur = base;
    CC.CATEGORIES.forEach(function (c) {
      if (c.header) { cur = { label: c.label, cats: [] }; sections.push(cur); }
      else cur.cats.push(c);
    });
    // Favourites pinned on top, always visible.
    var fav = base.cats.filter(function (c) { return c.id === 'fav'; })[0];
    if (fav) rail.appendChild(catButton(fav));
    renderGroup('Patterns', base.cats.filter(function (c) { return c.id !== 'fav'; }), true);
    sections.forEach(function (s) { renderGroup(s.label, s.cats, false); }); // packs/libraries collapsed by default
    // list rows
    var wrap = $('list'); wrap.innerHTML = '';
    var pats = visiblePatterns();
    if (!pats.length) {
      wrap.innerHTML = '<div class="empty">' + (state.cat === 'fav'
        ? 'No favourites yet. Click the star on a pattern to keep it here.'
        : 'No patterns match your search.') + '</div>';
      return;
    }
    pats.forEach(function (pat) {
      var row = document.createElement('div');
      row.className = 'row' + (state.playingId === pat.id ? ' playing' : '');
      row.dataset.id = pat.id;

      var star = document.createElement('button');
      star.className = 'star' + (isFav(pat.id) ? ' on' : '');
      star.title = 'Favourite';
      star.textContent = isFav(pat.id) ? '★' : '☆';
      star.onclick = function (ev) { ev.stopPropagation(); toggleFav(pat.id); render(); };

      var cv = document.createElement('canvas'); cv.className = 'strip';
      var name = document.createElement('div'); name.className = 'rname'; name.textContent = pat.name;
      var tags = document.createElement('div'); tags.className = 'rtags'; tags.textContent = pat.tags || pat.cat;
      var bars = document.createElement('div'); bars.className = 'rbars';
      bars.textContent = pat.bars + (pat.bars === 1 ? ' bar' : ' bars');
      var addBtn = document.createElement('button');
      addBtn.className = 'addarr'; addBtn.textContent = '+'; addBtn.title = 'Add to arrangement';
      addBtn.onclick = function (ev) { ev.stopPropagation(); addToArr(pat); };
      var placeBtn = document.createElement('button');
      placeBtn.className = 'place'; placeBtn.textContent = 'Place';
      placeBtn.onclick = function (ev) { ev.stopPropagation(); place(pat); };

      row.appendChild(star); row.appendChild(cv); row.appendChild(name); row.appendChild(tags);
      row.appendChild(bars); row.appendChild(addBtn); row.appendChild(placeBtn);
      row.onclick = function () { audition(pat); };
      wrap.appendChild(row);
      drawStrip(cv, pat);
    });
  }

  function markPlaying() {
    var rows = document.querySelectorAll('.row');
    rows.forEach(function (c) { c.classList.toggle('playing', c.dataset.id === state.playingId); });
  }

  function status(msg) { $('status').textContent = msg; }

  // ---- controls ----
  function wireControls() {
    // splash: click art to dismiss, click the banner logo to bring it back
    var splash = $('splash');
    if (splash) splash.onclick = function () { splash.style.display = 'none'; };
    var banner = document.querySelector('header .banner');
    if (banner) { banner.style.cursor = 'pointer'; banner.title = 'About Clicky Clippy'; banner.onclick = function () { if (splash) splash.style.display = 'flex'; }; }

    $('search').oninput = function () { state.search = this.value; render(); };

    var mapSel = $('map');
    CC.MAP_NAMES.forEach(function (m) {
      var o = document.createElement('option'); o.value = m; o.textContent = CC.MAP_LABELS[m]; mapSel.appendChild(o);
    });
    mapSel.value = state.map;
    mapSel.onchange = function () { state.map = this.value; savePrefs(); if (state.playingId) { var p = CC.byId(state.playingId); stopAudition(true); audition(p); } };

    var keySel = $('key');
    ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].forEach(function (n, i) {
      var o = document.createElement('option'); o.value = i; o.textContent = n; keySel.appendChild(o);
    });
    keySel.value = state.transpose;
    keySel.onchange = function () { state.transpose = parseInt(this.value, 10); savePrefs(); if (state.playingId) { var p = CC.byId(state.playingId); stopAudition(true); audition(p); } };

    var loopBtn = $('loop');
    loopBtn.classList.toggle('on', state.loop);
    loopBtn.onclick = function () { state.loop = !state.loop; loopBtn.classList.toggle('on', state.loop); savePrefs(); };

    $('stop').onclick = function () { stopAudition(); status('Stopped.'); };
    $('arrplace').onclick = placeArrangement;
    $('arrplay').onclick = function () { playArrangement(); };
    $('arrclear').onclick = function () { state.arrangement = []; state.arrCursor = 0; renderArrangement(); status('Arrangement cleared.'); };
    var tl = $('arrtl');
    if (tl) {
      var dragging = false;
      tl.addEventListener('mousedown', function (e) { dragging = true; tlScrub(e); });
      window.addEventListener('mousemove', function (e) { if (dragging) tlScrub(e); });
      window.addEventListener('mouseup', function () { dragging = false; });
    }
  }

  // ---- settings ----
  function wireSettings() {
    var modal = $('settings');
    $('settingsbtn').onclick = function () { renderLibs(); syncSettings(); modal.classList.add('show'); };
    $('settingsclose').onclick = function () { modal.classList.remove('show'); };
    modal.onclick = function (e) { if (e.target === modal) modal.classList.remove('show'); };
    var sk = $('set-kit');
    CC.MAP_NAMES.forEach(function (m) { var o = document.createElement('option'); o.value = m; o.textContent = CC.MAP_LABELS[m]; sk.appendChild(o); });
    var skey = $('set-key');
    ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].forEach(function (n, i) { var o = document.createElement('option'); o.value = i; o.textContent = n; skey.appendChild(o); });
    sk.onchange = function () { state.map = this.value; $('map').value = this.value; savePrefs(); if (state.playingId) { var p = CC.byId(state.playingId); stopAudition(true); audition(p); } };
    skey.onchange = function () { state.transpose = parseInt(this.value, 10); $('key').value = this.value; savePrefs(); };
    $('set-loop').onchange = function () { state.loop = this.checked; $('loop').classList.toggle('on', state.loop); savePrefs(); };
    $('set-snap').onchange = function () { state.snap = this.checked; savePrefs(); };
  }
  function syncSettings() {
    $('set-kit').value = state.map; $('set-key').value = state.transpose;
    $('set-loop').checked = !!state.loop; $('set-snap').checked = state.snap !== false;
  }
  function renderLibs() {
    var box = $('set-libs'); box.innerHTML = '';
    var libs = CC.listUserLibraries ? CC.listUserLibraries() : [];
    if (!libs.length) { box.innerHTML = '<div class="lmeta">No added libraries yet.</div>'; return; }
    libs.forEach(function (l) {
      var row = document.createElement('div'); row.className = 'librow';
      var cnt = CC.LIBRARY.filter(function (p) { return p.lib === l.name; }).length;
      var span = document.createElement('span'); span.innerHTML = l.name + ' <span class="lmeta">' + cnt + ' pattern' + (cnt === 1 ? '' : 's') + '</span>';
      var acts = document.createElement('span'); acts.className = 'libacts';
      var ren = document.createElement('button'); ren.className = 'ghost'; ren.textContent = 'Rename';
      var rm = document.createElement('button'); rm.textContent = 'Remove';
      ren.onclick = function () { startRename(row, l); };
      rm.onclick = async function () {
        await CC.removeUserLibrary(l.key);
        if (!CC.CATEGORIES.some(function (c) { return c.id === state.cat; })) state.cat = 'grooves';
        renderLibs(); render(); status('Removed library "' + l.name + '".');
      };
      acts.appendChild(ren); acts.appendChild(rm);
      row.appendChild(span); row.appendChild(acts); box.appendChild(row);
    });
  }
  function startRename(row, l) {
    row.innerHTML = '';
    var inp = document.createElement('input'); inp.type = 'text'; inp.className = 'renameinp'; inp.value = l.name;
    var acts = document.createElement('span'); acts.className = 'libacts';
    var save = document.createElement('button'); save.textContent = 'Save';
    var cancel = document.createElement('button'); cancel.className = 'ghost'; cancel.textContent = 'Cancel';
    save.onclick = async function () {
      var nn = inp.value.trim();
      if (nn && nn !== l.name) { await CC.renameLibrary(l.key, nn); renderLibs(); render(); status('Renamed to "' + nn + '".'); }
      else renderLibs();
    };
    cancel.onclick = function () { renderLibs(); };
    inp.onkeydown = function (e) { if (e.key === 'Enter') save.onclick(); else if (e.key === 'Escape') cancel.onclick(); };
    acts.appendChild(save); acts.appendChild(cancel);
    row.appendChild(inp); row.appendChild(acts);
    inp.focus(); inp.select();
  }

  // ---- drag in a MIDI folder ----
  function gatherDropped(dataTransfer, cb) {
    var items = dataTransfer.items, files = [], pending = 0, done = false;
    function finish() { if (done && pending === 0) cb(files); }
    function readEntry(entry, path) {
      if (entry.isFile) {
        pending++;
        entry.file(function (file) { file._rel = path + file.name; files.push(file); pending--; finish(); },
          function () { pending--; finish(); });
      } else if (entry.isDirectory) {
        pending++;
        var reader = entry.createReader();
        (function readBatch() {
          reader.readEntries(function (ents) {
            if (ents.length) { ents.forEach(function (e) { readEntry(e, path + entry.name + '/'); }); readBatch(); }
            else { pending--; finish(); }
          }, function () { pending--; finish(); });
        })();
      }
    }
    if (items && items.length && items[0].webkitGetAsEntry) {
      for (var i = 0; i < items.length; i++) { var en = items[i].webkitGetAsEntry && items[i].webkitGetAsEntry(); if (en) readEntry(en, ''); }
      done = true; finish();
    } else {
      cb(Array.prototype.slice.call(dataTransfer.files || []));
    }
  }

  async function handleDrop(dataTransfer) {
    status('Reading MIDI files...');
    gatherDropped(dataTransfer, async function (files) {
      var mids = files.filter(function (f) { return /\.(mid|midi)$/i.test(f.name); });
      if (!mids.length) { status('No MIDI files found in what you dropped.'); return; }
      status('Parsing ' + mids.length + ' MIDI file' + (mids.length === 1 ? '' : 's') + '...');
      try {
        var libs = await CC.importMidiFiles(mids);
        var total = 0, names = [], warn = '';
        for (var li = 0; li < libs.length; li++) { var lib = libs[li]; var r = await CC.addUserLibrary(lib); total += lib.patterns.length; names.push(lib.name); if (r && !r.ok) warn = ' (' + r.error + ')'; }
        if (names.length && libs[0].categories.length) state.cat = libs[0].categories[0].id;
        render();
        status('Added ' + total + ' pattern' + (total === 1 ? '' : 's') + ' from ' + names.join(', ') + warn);
      } catch (e) { status('Import failed: ' + (e && e.message ? e.message : e)); }
    });
  }

  function wireDrop() {
    var zone = $('drop'), main = document.querySelector('main');
    function over(e) { e.preventDefault(); zone.classList.add('hot'); }
    function leave() { zone.classList.remove('hot'); }
    [zone, main].forEach(function (el) {
      el.addEventListener('dragover', over);
      el.addEventListener('dragleave', leave);
      el.addEventListener('drop', function (e) { e.preventDefault(); leave(); handleDrop(e.dataTransfer); });
    });
  }

  async function boot() {
    try { if (CC.loadCachedLibraries) await CC.loadCachedLibraries(); } catch (e) { }
    var pf = loadPrefs();
    if (pf.map) state.map = pf.map;
    if (pf.transpose != null) state.transpose = pf.transpose;
    if (pf.loop != null) state.loop = pf.loop;
    state.snap = pf.snap !== false;
    wireControls();
    wireSettings();
    render();
    renderArrangement();
    wireDrop();
    connect();
    window.addEventListener('resize', function () {
      document.querySelectorAll('.row').forEach(function (c) {
        var pat = CC.byId(c.dataset.id); var cv = c.querySelector('canvas'); if (pat && cv) drawStrip(cv, pat);
      });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
