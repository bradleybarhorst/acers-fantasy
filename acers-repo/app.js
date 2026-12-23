/* Acers Draft - UI. Rules: engine.js + league.js. Storage: store.js. */
(function () {
  'use strict';
  var STYLE = League.STYLE, SLOTS = [];
  var eng, eng0, P, meta, store, uid, engCache = {};
  var STD = GameEngine.STANDARD;
  var GAMES = {
    acers: { name: 'Acers Draft', blurb: 'Start with a few coins and a roster of cheap players. Win weekly matchups to earn coins, then trade up to stars.' },
    traditional: { name: 'Traditional Draft', blurb: 'Classic snake draft before week 1 with a pick clock, then free add/drops. Weekly head-to-head matchups.' },
    survival: { name: 'Survivor', blurb: 'NFL pick\'em, not fantasy. Each week pick one real team to win. Win and you advance, lose and you\'re out. Each team can be used only once. Last one standing wins.' }
  };
  var SIZES = [4, 6, 8, 10, 12, 14, 16, 18, 20, 24, 32];
  function NOW() { return Date.now() + ((typeof store !== 'undefined' && store && store.skew) || 0); }   // device clock corrected to the server clock when hosted
  var BUILD = '2026-12-23c';
  var CASH_ENABLED = false;   // cash games are switched off until licensing and payments are sorted (see chat notes)
  var S = {
    screen: 'boot', cur: null, view: 'team', sel: null, modal: null, toastT: 0, tickN: 0,
    home: {
      mine: null, open: null, err: '', busy: false, code: '', tab: 'create', acct: { mode: 'idle', email: '', pw: '', msg: '', busy: false },
      f: { team: '', name: '', vis: 'private', cash: false, fee: 10, purchases: false, size: 12, bots: true, game: 'acers', fmt: 'standard', clock: 'practice',
        counts: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, K: 1, DEF: 1, BN: 10 } }
    },
    f: { pos: 'ALL', q: '', sort: 'ppg', afford: true, hideTaken: true, limit: 50 }
  };
  var lastTs = 0;

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function f1(n) { return (Math.round(n * 10) / 10).toFixed(1); }
  function money(n) { return '$' + (Math.round(n * 100) / 100).toFixed(2).replace(/\.00$/, ''); }
  function ord(n) { var s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
  function coin() { return '<span class="coin"></span>'; }
  function pill(pos) { return '<span class="pos ' + pos + '">' + pos + '</span>'; }
  function rec(t) { return t.w + '-' + t.l + (t.t ? '-' + t.t : ''); }
  function toast(msg) {
    var t = $('toast'); t.innerHTML = '<div class="toast" role="status">' + esc(msg) + '</div>';
    clearTimeout(S.toastT); S.toastT = setTimeout(function () { t.innerHTML = ''; }, 3200);
  }
  function fmtLeft(ms) {
    if (ms <= 0) return 'now';
    var m = Math.floor(ms / 60000), d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60);
    return d ? d + 'd ' + h + 'h' : h ? h + 'h ' + (m % 60) + 'm' : (m % 60) + 'm';
  }
  function fmtClock(ms) { var s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2); }
  function fmtDate(ms) { return new Date(ms).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }

  // ---------------------------------------------------------------- formats, engines, helpers
  function slotsFromCounts(c) {
    var s = []; ['QB', 'RB', 'WR', 'TE', 'FLEX', 'K', 'DEF'].forEach(function (k) { for (var i = 0; i < (c[k] | 0); i++) s.push(k); }); return s;
  }
  function formatOf(l) { var f = l.format || {}; return { slots: f.slots && f.slots.length ? f.slots : STD, bench: f.bench == null ? 10 : f.bench }; }
  function engineFor(l) {
    var f = formatOf(l), key = f.slots.join(',') + '|' + f.bench;
    return engCache[key] || (engCache[key] = GameEngine.create(P, meta, { slots: f.slots, bench: f.bench }));
  }
  function slotsLabel(l) {
    var f = formatOf(l), c = {}; f.slots.forEach(function (s) { c[s] = (c[s] || 0) + 1; });
    return Object.keys(c).map(function (k) { return c[k] > 1 ? c[k] + '\u00d7' + k : k; }).join(' / ') + ' + ' + f.bench + ' bench';
  }
  function liveStart() {
    var now = NOW();
    for (var w = 0; w < meta.weeks; w++) if (meta.lock[w] > now) return w <= eng0.lastWeek ? w : null;
    return null;
  }
  function liveStartSurv() {
    var now = NOW();
    for (var w = 0; w < meta.weeks; w++) if ((meta.games[w] || []).some(function (g) { return g[2] > now; })) return w;
    return null;
  }
  function liveWhy() {
    var now = NOW();
    for (var w = 0; w < meta.weeks; w++) if (meta.lock[w] > now) return 'week ' + (w + 1) + ' is next, but its prices need week ' + w + ' results first. Try a practice league meanwhile.';
    return 'the ' + meta.season + ' regular season is over. Try a practice league.';
  }
  function leagueStatus(l, teams) {
    var start = l.startWeek | 0, now = NOW();
    var locked = l.game === 'survival' && l.clock === 'live' ? now >= Math.max.apply(null, (meta.games[start] || [[0, 0, 0]]).map(function (g) { return g[2]; })) : l.clock === 'live' ? now >= meta.lock[start] : (l.adv || []).length > 0;
    if (l.game === 'traditional' && l.draftAt != null) locked = true;
    return { humans: Math.min(teams.length, l.size), locked: locked, full: teams.length >= l.size };
  }
  function recompute() {
    var c = S.cur; if (!c || !c.league) return;
    try {
      if (c.league.game === 'survival') {
        c.ds = Survivor.derive({ meta: meta, league: c.league, teams: c.teams, now: NOW() });
        c.ds.humans = c.ds.teams.filter(function (t) { return t.isHuman; }).length;
        c.me = c.ds.teams.filter(function (t) { return t.uid === uid; })[0] || null; c.err = ''; return;
      }
      eng = c.eng = c.eng || engineFor(c.league); SLOTS = eng.SLOTS;
      c.ds = League.derive({ eng: eng, meta: meta, league: c.league, teams: c.teams, now: NOW() }, c.cache);
      c.me = c.ds.teams.filter(function (t) { return t.uid === uid; })[0] || null;
      c.err = '';
    } catch (e) { c.err = 'Could not compute league: ' + e.message; if (window.console) console.error(e); }
  }
  function myDoc() { return S.cur.teams.filter(function (t) { return t.uid === uid; })[0] || null; }
  function pr(p, w) { return S.cur.ds.coinsOn ? eng.price(p, w) : 0; }
  function sp(p, w) { return S.cur.ds.coinsOn ? eng.sellPrice(p, w) : 0; }
  function termChips(l) {
    var g = GAMES[l.game || 'acers'], c = [g.name, l.size + ' teams', l.bots === false ? 'no bots' : 'bots fill empty seats', l.clock === 'live' ? 'live season' : 'practice replay'];
    c.push(CASH_ENABLED && l.cash && l.cash.on ? money(l.cash.fee) + ' entry' : 'free');
    return c.map(function (x, i) { return '<span class="tag ' + (i === 4 && l.cash && l.cash.on ? 'out' : '') + '">' + esc(x) + '</span>'; }).join(' ');
  }

  // ---------------------------------------------------------------- navigation
  function goHome() {
    if (S.cur && S.cur.unsub) S.cur.unsub();
    S.cur = null; S.screen = 'home'; S.modal = null; S.sel = null; eng = eng0; SLOTS = eng0.SLOTS;
    history.replaceState(null, '', location.pathname + location.search);
    loadHome(); render();
  }
  function openLeague(lid) {
    if (S.cur && S.cur.unsub) S.cur.unsub();
    var c = S.cur = { lid: lid, league: null, teams: [], ds: null, me: null, cache: {}, err: '', loading: true, eng: null, board: [] };
    store.getBoard(lid).then(function (ids) { if (S.cur === c) { c.board = ids || []; if (!c.loading) render(); } });
    S.screen = 'league'; S.view = 'team'; S.sel = null; S.modal = null;
    var t = setTimeout(function () { if (c.loading) { c.timeout = true; render(); } }, 10000);
    c.unsub = store.watch(lid, function (snap) {
      if (S.cur !== c) return;
      clearTimeout(t); c.loading = false; c.timeout = false;
      c.league = snap.league; c.teams = snap.teams;
      recompute(); maybeShowResults(); render();
    });
    render();
  }
  function loadHome() {
    var h = S.home; h.mine = null; h.open = null;
    store.getMine().then(function (ids) {
      return Promise.all(ids.map(function (id) {
        return new Promise(function (res) {
          var un = store.watch(id, function (snap) { setTimeout(function () { un(); }, 0); res(snap); });
          setTimeout(function () { res(null); }, 8000);
        });
      }));
    }).then(function (arr) { h.mine = arr.filter(Boolean); if (S.screen === 'home') renderHome(); })
      .catch(function () { h.mine = []; if (S.screen === 'home') renderHome(); });
    store.listPublic().then(function (arr) {
      h.open = arr.filter(function (s) { var st = leagueStatus(s.league, s.teams); return !st.locked && !st.full; });
      if (S.screen === 'home') renderHome();
    }).catch(function () { h.open = []; if (S.screen === 'home') renderHome(); });
  }

  // ---------------------------------------------------------------- creating / joining
  function syncForm() {
    var f = S.home.f;
    function v(id) { var e = $(id); return e ? e.value : null; }
    if (v('f-team') != null) f.team = v('f-team');
    if (v('f-name') != null) f.name = v('f-name');
    if (v('f-fee') != null) f.fee = +v('f-fee') || 0;
    if (v('f-size') != null) f.size = +v('f-size');
    if ($('f-bots')) f.bots = $('f-bots').checked;
    if ($('f-purch')) f.purchases = $('f-purch').checked;
    Object.keys(f.counts).forEach(function (k) { if (v('f-c-' + k) != null) f.counts[k] = Math.max(0, Math.min(8, +v('f-c-' + k) || 0)); });
    if ($('jcode')) S.home.code = $('jcode').value;
  }
  function teamName() { var n = (S.home.f.team || '').trim(); return n || 'My Team'; }
  function newTeamDoc(name) { return { uid: uid, name: name, joinedAt: NOW(), acts: [] }; }
  function createLeague() {
    syncForm();
    if (overLimit(S.home.f.clock)) return;
    var h = S.home, f = h.f, live = f.clock === 'live', start = live ? (f.game === 'survival' ? liveStartSurv() : liveStart()) : 0;
    if (live && start == null) { h.err = 'No live game can start right now: ' + liveWhy(); renderHome(); return; }
    var slots = f.fmt === 'standard' ? STD.slice() : slotsFromCounts(f.counts), bench = f.fmt === 'standard' ? 10 : f.counts.BN;
    if (!slots.length) { h.err = 'Custom format needs at least one starting spot.'; renderHome(); return; }
    if (slots.length + bench > 20) { h.err = 'Rosters are limited to 20 players.'; renderHome(); return; }
    var need = (f.bots ? f.size : 2) * (slots.length + bench), pool = P.length * 0.85;
    if (f.bots && need > pool) { h.err = 'Too many roster spots for the player pool (' + need + ' needed, about ' + Math.floor(pool) + ' available). Use fewer teams or a smaller bench.'; renderHome(); return; }
    if (slots.filter(function (s) { return s !== 'FLEX'; }).length + 0 > 0 || true) { /* any mix is allowed */ }
    if (CASH_ENABLED && f.cash && !(f.fee >= 1)) { h.err = 'Enter an entry fee of at least $1, or choose Free.'; renderHome(); return; }
    var doc = {
      name: (f.name || '').trim() || 'My Game', code: Store.rid(6).toUpperCase(), clock: f.clock, game: f.game, size: f.size, bots: !!f.bots,
      public: f.vis === 'public', cash: { on: CASH_ENABLED && !!f.cash, fee: CASH_ENABLED && f.cash ? f.fee : 0, purchases: CASH_ENABLED && !!(f.cash && f.purchases) },
      format: { type: f.fmt, slots: slots, bench: bench }, startWeek: start, season: meta.season,
      seed: Math.floor(Math.random() * 4e9), createdBy: uid, createdAt: NOW(), adv: [], draftAt: null, pickSecs: 60
    };
    h.busy = true; h.err = ''; renderHome();
    store.createLeague(doc).then(function (lid) {
      return store.putTeam(lid, newTeamDoc(teamName())).then(function () { return store.addMine(lid); }).then(function () { h.busy = false; h.f = { team: f.team, name: '', vis: 'private', cash: false, fee: 10, purchases: false, size: 12, bots: true, game: 'acers', fmt: 'standard', clock: 'practice', counts: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, K: 1, DEF: 1, BN: 10 } }; openLeague(lid); });
    }).catch(function (e) { h.busy = false; h.err = 'Could not create the game (' + ((e && e.code) || 'error') + '). ' + ((e && (e.message || '')) + ' ' + ((e && e.details) || '') + ' ' + ((e && e.hint) || '')).trim(); renderHome(); });
  }
  function doJoin(lid) {
    var h = S.home; h.busy = true; renderHome();
    store.putTeam(lid, newTeamDoc(teamName())).then(function () { return store.addMine(lid); }).then(function () { h.busy = false; S.modal = null; openLeague(lid); })
      .catch(function () { h.busy = false; h.err = 'Could not join the game.'; renderHome(); });
  }
  // Plans: free accounts can be in FREE_LIVE_LIMIT live games at once; premium ($4.99) lifts that and removes ads.
  // There is no payment system behind this yet, so premium can't be bought here and the flag stays false.
  var FREE_LIVE_LIMIT = 2, ADS_ENABLED = false;
  function isPremium() { return !!S.premium; }
  function liveCount() {
    var over = meta.lock[meta.weeks - 1] + 7 * 864e5 < NOW();
    return over ? 0 : (S.home.mine || []).filter(function (x) { return x.league.clock === 'live'; }).length;
  }
  function overLimit(clock) {
    if (isPremium() || clock !== 'live' || liveCount() < FREE_LIVE_LIMIT) return false;
    S.modal = { type: 'limit' }; renderHome(); return true;
  }
  function requestJoin(snap) {
    if (overLimit(snap.league.clock)) return;            // cash games ask for an explicit OK first
    syncForm(); var l = snap.league;
    if (CASH_ENABLED && l.cash && l.cash.on) { S.modal = { type: 'joinconfirm', lid: l.id, league: l }; renderHome(); } else doJoin(l.id);
  }
  function joinByCode() {
    syncForm(); var h = S.home, code = h.code.trim().toUpperCase(); h.err = '';
    if (!code) { h.err = 'Enter an invite code.'; renderHome(); return; }
    h.busy = true; renderHome();
    store.findByCode(code).then(function (snap) {
      h.busy = false;
      if (!snap) { h.err = 'No game found with code ' + code + '.'; renderHome(); return; }
      if (snap.teams.some(function (t) { return t.uid === uid; })) { openLeague(snap.league.id); return; }
      var st = leagueStatus(snap.league, snap.teams);
      if (st.locked || st.full) { h.err = st.full ? 'That game is full.' : 'That game has already started.'; renderHome(); return; }
      requestJoin(snap);
    }).catch(function () { h.busy = false; h.err = 'Could not look that code up.'; renderHome(); });
  }

  // ---------------------------------------------------------------- in-league actions
  function canAct(a) {
    var c = S.cur, ph = c.ds.phase;
    if (!c.me || c.me.out != null) return false;
    if (a.t === 'pick') return ph === 'draft' && c.ds.draft.started;
    return ph === 'open' && !c.ds.lobby;
  }
  function act(a) {
    var c = S.cur;
    if (!canAct(a)) { toast(c.ds.lobby ? 'The host has not opened the market yet. Plan on your draft board for now.' : c.ds.phase === 'draft' ? 'The draft is in progress.' : 'The market is closed right now.'); return false; }
    var doc = myDoc(); if (!doc) return false;
    a.ts = Math.max(NOW(), lastTs + 1); lastTs = a.ts; a.n = doc.acts.length + 1;
    var next = Object.assign({}, doc, { acts: doc.acts.concat([a]) });
    c.teams = c.teams.filter(function (t) { return t.uid !== uid; }).concat([next]);
    recompute();
    var failed = c.ds.fails.filter(function (f) { return f.uid === uid && f.ts === a.ts; })[0];
    if (failed) {
      c.teams = c.teams.filter(function (t) { return t.uid !== uid; }).concat([doc]);
      recompute(); toast(failed.reason); render(); return false;
    }
    if (a.t === 'pick') toast('Drafted ' + (P[a.id] ? P[a.id].n : 'player'));
    store.putTeam(c.lid, next).catch(function (e) {
      if (S.cur === c) { c.teams = c.teams.filter(function (t) { return t.uid !== uid; }).concat([doc]); recompute(); render(); }
      toast('Could not save that move: ' + ((e && e.message) || 'check your connection') + '. It was undone.');
    });
    return true;
  }
  function watchFails() {
    var c = S.cur; if (!c || !c.ds || !c.me) return;
    var seen = c.seenFails = c.seenFails || {};
    c.ds.fails.forEach(function (f) {
      var k = f.uid + ':' + f.ts; if (f.uid !== uid || seen[k]) return; seen[k] = 1;
      if (c.initFails) toast((f.t === 'buy' || f.t === 'pick' ? 'Failed: ' : 'Move failed: ') + f.reason);
    });
    c.initFails = true;
  }
  function seenKey() { return 'r2r.seen.' + S.cur.lid + '.' + uid; }
  function maybeShowResults() {
    var c = S.cur; if (!c.me || !c.ds) return;
    if (c.league.game === 'survival') { watchFails(); return; }
    var n = c.me.hist.length, seen = 0;
    try { seen = +localStorage.getItem(seenKey()) || 0; } catch (e) { /* ignore */ }
    if (!c.shownOnce && n > seen && n > 0) { c.shownOnce = true; S.modal = { type: 'results', i: n - 1 }; }
    watchFails();
  }

  // ---------------------------------------------------------------- shared bits
  function statLine(p, w) {
    var r = eng.recentAvg(p, w);
    return f1(eng.effPpg(p, w)) + ' ppg' + (r == null ? '' : ' &middot; L3 ' + f1(r));
  }
  function projected(lineup, w) {
    var s = 0; lineup.forEach(function (id) { if (id != null && !eng.isBye(P[id], w)) s += eng.form(P[id], w); }); return s;
  }
  function lineupOf(t) { var l = t.lineup.slice(); while (l.length < SLOTS.length) l.push(null); return l; }
  function chartSVG(ds) {
    var me = S.cur.me, n = me ? me.hist.length : 0;
    if (!n) return '<p class="hint">Your points-per-week chart appears after your first scored week.</p>';
    var you = me.hist.map(function (h) { return h.pts; });
    var avg = me.hist.map(function (h, i) {
      var s = 0, k = 0; ds.teams.forEach(function (t) { if (t.hist[i]) { s += t.hist[i].pts; k++; } }); return k ? s / k : 0;
    });
    var W = 640, H = 230, l = 34, r = 14, t = 14, b = 28, span = Math.max(meta.weeks - ds.start - 1, 1);
    var max = Math.max(60, Math.ceil(Math.max.apply(null, you.concat(avg)) / 40) * 40);
    var x = function (i) { return l + (n === 1 ? (W - l - r) / 2 : i * (W - l - r) / span); };
    var y = function (v) { return t + (H - t - b) * (1 - v / max); };
    var s = '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Your weekly points compared with the league average">';
    for (var v = 0; v <= max; v += 40) s += '<line class="grid" x1="' + l + '" x2="' + (W - r) + '" y1="' + y(v) + '" y2="' + y(v) + '"/><text x="' + (l - 6) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + v + '</text>';
    for (var i = 0; i <= span; i += 3) s += '<text x="' + x(i) + '" y="' + (H - 8) + '" text-anchor="middle">W' + (ds.start + i + 1) + '</text>';
    function line(vals, color, sw) {
      var pts = vals.map(function (q, i) { return x(i) + ',' + y(q); }).join(' '), last = vals.length - 1;
      return '<polyline points="' + pts + '" fill="none" stroke="' + color + '" stroke-width="' + sw + '" stroke-linejoin="round" stroke-linecap="round"/><circle cx="' + x(last) + '" cy="' + y(vals[last]) + '" r="4" fill="' + color + '"/>';
    }
    s += line(avg, '#8fa0c4', 2) + line(you, '#3ddc84', 3) + '</svg>';
    return '<div class="legend"><span><i style="background:#3ddc84"></i>' + esc(me.name) + '</span><span><i style="background:#8fa0c4"></i>League average</span></div>' + s;
  }
  function standingsHTML(ds) {
    var st = League.standings(ds), w = Math.min(ds.week, meta.weeks - 1), surv = ds.game === 'survival';
    var h = '<table><thead><tr><th>#</th><th>Team</th><th>' + (surv ? 'Status' : 'W-L') + '</th><th>PF</th><th title="Projected weekly score of best lineup">Power</th></tr></thead><tbody>';
    st.forEach(function (t, i) {
      var status = surv ? (t.out == null ? 'Alive' : 'Out wk ' + (t.out + 1)) : rec(t);
      h += '<tr' + (t.uid === uid ? ' class="me"' : '') + ' data-act="viewteam" data-i="' + t.idx + '" role="button" tabindex="0" style="cursor:pointer"><td>' + (i + 1) + '</td><td>' + esc(t.name) + (t.isHuman ? '' : ' <small>' + (ds.coinsOn ? STYLE[t.strategy] : 'AI') + '</small>') + '</td><td>' + status + '</td><td>' + f1(t.pf) + '</td><td>' + (t.out != null ? '-' : f1(eng.lineupValue(t.roster, w))) + '</td></tr>';
    });
    return h + '</tbody></table>';
  }
  function gamesHTML(res, ds) {
    if (res.survival) {
      return '<div class="scores">' + res.survival.slice().sort(function (a, b) { return b.pts - a.pts; }).map(function (r) {
        var t = ds.teams[r.idx], dead = res.eliminated === r.idx;
        return '<div class="g' + (t.uid === uid ? ' me' : '') + '" style="grid-template-columns:1fr auto"><span style="text-align:left' + (dead ? ';color:var(--red)' : '') + '">' + esc(t.name) + (dead ? ' &mdash; eliminated' : '') + '</span><span>' + f1(r.pts) + '</span></div>';
      }).join('') + '</div>';
    }
    return '<div class="scores">' + res.games.map(function (g) {
      var a = ds.teams[g.a], b = ds.teams[g.b], mine = a.uid === uid || b.uid === uid;
      return '<div class="g' + (mine ? ' me' : '') + '"><span class="' + (g.sa > g.sb ? 'win' : '') + '">' + esc(a.name) + ' ' + f1(g.sa) + '</span><span>&ndash;</span><span class="' + (g.sb > g.sa ? 'win' : '') + '" style="text-align:left">' + f1(g.sb) + ' ' + esc(b.name) + '</span></div>';
    }).join('') + '</div>';
  }

  // ---------------------------------------------------------------- rendering
  function render() { if (S.screen === 'home') renderHome(); else if (S.screen === 'league') renderLeague(); }
  function setChips(html) { $('chips').innerHTML = html; }
  function dataChip() { return '<span class="chip" title="Live nflverse data">' + meta.season + ' &middot; thru wk ' + eng0.lastWeek + '</span>'; }
  function seg(k, opts, cur) {
    return '<div class="seg" role="group">' + opts.map(function (o) {
      return '<button data-act="set" data-k="' + k + '" data-v="' + o[0] + '" aria-pressed="' + (String(cur) === String(o[0])) + '">' + o[1] + '</button>';
    }).join('') + '</div>';
  }

  function wizardHTML() {
    var h = S.home, f = h.f, ls = f.game === 'survival' ? liveStartSurv() : liveStart(), busy = h.busy ? ' disabled' : '';
    var pool = f.fee * f.size * 0.8;
    var out = '<div class="card"><h2>Create a game</h2>' +
      '<label class="lab">Your team name<input id="f-team" maxlength="24" value="' + esc(f.team) + '" placeholder="e.g. Scrub Club"></label>' +
      '<label class="lab">Game name<input id="f-name" maxlength="30" value="' + esc(f.name) + '" placeholder="e.g. Office League"></label>' +
      '<div class="lab">Privacy</div>' + seg('vis', [['private', 'Private (invite code)'], ['public', 'Public (listed)']], f.vis) +
      (CASH_ENABLED ? '<div class="lab">Entry</div>' + seg('cash', [['false', 'Free game'], ['true', 'Cash game']], f.cash) : '');
    if (CASH_ENABLED && f.cash) {
      out += '<div class="subcard"><label class="lab">Entry fee per team (USD)<input id="f-fee" type="number" min="1" max="1000" step="1" value="' + esc(f.fee) + '"></label>' +
        '<label class="switch"><input type="checkbox" id="f-purch" ' + (f.purchases ? 'checked' : '') + '> Allow real-money in-game purchases</label>' +
        '<p class="hint">Prize pool is 80% of all entry fees from real managers' + (f.purchases ? ' and in-game purchases' : '') + '. With every seat taken by a real manager that is about <b>' + money(pool) + '</b>, paid 50% / 30% / 20% to the top three real managers. AI teams pay nothing and win nothing; their share passes to the next real manager.</p>' +
        '<p class="hint" style="color:var(--gold)">This app does not collect or send money. Fees and prizes are recorded as the game\'s terms and settled by the commissioner outside the app.' + (f.purchases ? ' In-game purchases are saved as a rule but not available yet: there is no payment system in this version.' : '') + '</p></div>';
    }
    out += '<label class="lab">Total teams<select id="f-size">' + SIZES.map(function (n) { return '<option value="' + n + '"' + (n === f.size ? ' selected' : '') + '>' + n + ' teams</option>'; }).join('') + '</select></label>' +
      '<label class="switch"><input type="checkbox" id="f-bots" ' + (f.bots ? 'checked' : '') + '> AI bots replace empty team slots when the season begins</label>' +
      '<p class="hint">' + (f.bots ? 'Bots fill any seats nobody joined. These are computer-controlled teams.' : 'Only real managers play: the game uses however many join (at least 2). Odd numbers get a bye each week.') + '</p>' +
      '<div class="lab">Game mode</div><div class="modes">' + Object.keys(GAMES).map(function (k) {
        return '<button class="mode" data-act="set" data-k="game" data-v="' + k + '" aria-pressed="' + (f.game === k) + '"><b>' + GAMES[k].name + '</b><small>' + GAMES[k].blurb + '</small></button>';
      }).join('') + '</div>' +
      (f.game === 'survival' ? '<p class="hint">Survivor is an NFL pick\'em, so there are no rosters. Each week you pick one team to win.</p>' : '<div class="lab">Roster format</div>' + seg('fmt', [['standard', 'Standard'], ['custom', 'Custom']], f.fmt));
    if (f.game === 'survival') { /* no roster */ }
    else if (f.fmt === 'standard') out += '<p class="hint">QB / RB / RB / WR / WR / TE / FLEX / K / DEF, plus 10 bench spots.</p>';
    else {
      var lab = { QB: 'QB', RB: 'RB', WR: 'WR', TE: 'TE', FLEX: 'FLEX (RB/WR/TE)', K: 'K', DEF: 'DEF', BN: 'Bench' };
      out += '<div class="counts">' + Object.keys(f.counts).map(function (k) {
        return '<label>' + lab[k] + '<input id="f-c-' + k + '" type="number" min="0" max="8" value="' + f.counts[k] + '"></label>';
      }).join('') + '</div><p class="hint">' + slotsFromCounts(f.counts).length + ' starters + ' + f.counts.BN + ' bench = ' + (slotsFromCounts(f.counts).length + f.counts.BN) + ' players per team (max 20).</p>';
    }
    out += '<div class="lab">Season</div>' + seg('clock', [['practice', 'Practice replay'], ['live', 'Live season']], f.clock) +
      '<p class="hint">' + (f.clock === 'live' ? (ls == null ? 'Unavailable right now: ' + esc(liveWhy()) : 'Starts with week ' + (ls + 1) + (f.game === 'survival' ? '; each pick locks at its own game\'s kickoff.' : '; locks at that week\'s first kickoff (' + fmtDate(meta.lock[ls]) + ') and scores from real games.')) : 'Replays the ' + meta.season + ' season so far (weeks 1-' + eng0.lastWeek + '). The creator plays each week when ready.') + '</p>' +
      (h.err ? '<p class="hint" style="color:var(--red)">' + esc(h.err) + '</p>' : '') +
      '<div class="row-actions"><button class="btn go big" data-act="create"' + busy + '>Create game</button></div></div>';
    return out;
  }
  function joinHTML() {
    var h = S.home, busy = h.busy ? ' disabled' : '';
    var open = h.open == null ? '<p class="hint">Looking for open games&hellip;</p>' : !h.open.length ? '<p class="hint">No public games are waiting for managers. Create one!</p>' :
      h.open.map(function (s, i) {
        var l = s.league, st = leagueStatus(l, s.teams), joined = s.teams.some(function (t) { return t.uid === uid; });
        return '<div class="mrow" style="grid-template-columns:minmax(0,1fr) auto"><div style="min-width:0"><div class="pn">' + esc(l.name) + '</div><div class="ps">' + st.humans + '/' + l.size + ' managers &middot; ' + termChips(l) + '</div></div>' +
          (joined ? '<button class="btn go" data-act="open" data-lid="' + esc(l.id) + '">Open</button>' : '<button class="btn go" data-act="joinpub" data-i="' + i + '"' + busy + '>Join</button>') + '</div>';
      }).join('');
    return '<div class="card"><h2>Join a game</h2><label class="lab">Your team name<input id="f-team" maxlength="24" value="' + esc(h.f.team) + '" placeholder="e.g. Scrub Club"></label>' +
      '<div class="lab">Invite code</div><div class="filters"><input type="search" id="jcode" placeholder="Invite code" value="' + esc(h.code) + '" maxlength="8" style="text-transform:uppercase"><button class="btn go" data-act="joincode"' + busy + '>Join</button></div>' +
      (h.err ? '<p class="hint" style="color:var(--red)">' + esc(h.err) + '</p>' : '') + '</div>' +
      '<div class="card"><h2>Open public games</h2>' + open + '</div>';
  }
  function renderHome() {
    document.body.dataset.view = 'home'; $('dock').innerHTML = '';
    if (S.screen === 'home' && $('f-team')) syncForm();
    var h = S.home;
    setChips(dataChip());
    var banner = store.kind === 'local' ? '<div class="card" style="border-color:var(--gold)"><b>Offline mode.</b> <small>The shared database is not available in this view, so games you create stay on this device. Open the page signed in to play with others.' + (store.why ? ' <b>Reason: ' + esc(store.why) + '</b>' : '') + '</small></div>' : '';
    var mine = h.mine == null ? '<p class="hint">Loading your games&hellip;</p>' : !h.mine.length ? '<p class="hint">You are not in a game yet. Create one or join with a code.</p>' :
      h.mine.map(function (s) {
        var l = s.league, st = leagueStatus(l, s.teams);
        return '<div class="mrow" style="grid-template-columns:minmax(0,1fr) auto"><div style="min-width:0"><div class="pn">' + esc(l.name) + '</div><div class="ps">' + st.humans + '/' + l.size + ' managers &middot; code ' + esc(l.code) + ' &middot; ' + (st.locked ? 'underway' : 'waiting to start') + '</div><div class="ps">' + termChips(l) + '</div></div><button class="btn go" data-act="open" data-lid="' + esc(l.id) + '">Open</button></div>';
      }).join('');
    $('app').innerHTML =
      '<section class="hero" style="padding-bottom:0"><h1>Acers-<i>Fantasy Football</i></h1>' +
      '<p>Build a team, beat your league, and climb from scrubs to stars. Every player belongs to one team per game, so be quick on the stars.</p>' +
      '<div class="startform"><button class="btn ' + (h.tab === 'create' ? 'go ' : '') + 'big" data-act="tab" data-t="create">Create game</button><button class="btn ' + (h.tab === 'join' ? 'go ' : '') + 'big" data-act="tab" data-t="join">Join game</button></div></section>' +
      banner + '<div class="homegrid"><div>' + (h.tab === 'create' ? wizardHTML() : joinHTML()) + '</div><div><div class="card"><h2>Your games</h2>' + mine + '</div>' + acctHTML() + '</div></div>' +
      '<p class="fine">Build ' + BUILD + '. Live data comes from the free nflverse database (' + meta.season + ' season, refreshed ' + new Date(meta.builtAt).toLocaleDateString() + '). Prices start from last season\'s stats and move with this season\'s games.</p>';
    renderModal();
  }


  // ---------------------------------------------------------------- account (hosted version only)
  function acctHTML() {
    if (!store.account) return '';
    var A = S.home.acct, ac = store.account, h = '<div class="card" id="acct"><h2>Account</h2>';
    function field(id, type, label, val, auto) { return '<label class="lab">' + label + '<input id="' + id + '" type="' + type + '" value="' + esc(val) + '" autocomplete="' + auto + '"></label>'; }
    if (A.mode === 'newpw') {
      h += '<p class="hint" style="margin-top:0">Choose a new password.</p>' + field('acct-pw', 'password', 'New password (6+ characters)', A.pw, 'new-password') +
        '<button class="btn go" data-act="acct-setpw"' + (A.busy ? ' disabled' : '') + '>Set password</button>';
    } else if (!ac.isGuest()) {
      h += '<p class="hint" style="margin-top:0">Signed in as <b style="color:#fff">' + esc(ac.email()) + '</b>. Your games follow you to any device.</p><button class="btn" data-act="acct-out">Sign out</button>';
    } else if (A.mode === 'signin') {
      h += '<p class="hint" style="margin-top:0">Sign in to an existing account. Games from this guest session stay with the guest.</p>' + field('acct-email', 'email', 'Email', A.email, 'email') + field('acct-pw', 'password', 'Password', A.pw, 'current-password') +
        '<div class="row-actions"><button class="btn go" data-act="acct-in"' + (A.busy ? ' disabled' : '') + '>Sign in</button><button class="btn" data-act="acct-forgot">Forgot password</button><button class="btn" data-act="acct-mode" data-m="idle">Back</button></div>';
    } else {
      h += '<p class="hint" style="margin-top:0">You are playing as a guest, so your games live only in this browser. Add an email and password to keep them on any device.</p>' + field('acct-email', 'email', 'Email', A.email, 'email') + field('acct-pw', 'password', 'Password (6+ characters)', A.pw, 'new-password') +
        '<div class="row-actions"><button class="btn go" data-act="acct-save"' + (A.busy ? ' disabled' : '') + '>Save account</button><button class="btn" data-act="acct-mode" data-m="signin">I already have an account</button></div>';
    }
    return h + (A.msg ? '<p class="hint" style="color:var(--gold)">' + esc(A.msg) + '</p>' : '') + '</div>';
  }
  function acctDo(kind) {
    var A = S.home.acct, ac = store.account;
    var email = (A.email || '').trim(), pw = A.pw || '';
    function fail(e) { A.busy = false; A.msg = (e && e.message) || 'Something went wrong.'; renderHome(); }
    function need(p) { if ((p.email && !/^\S+@\S+\.\S+$/.test(email)) || (p.pw && pw.length < 6)) { A.msg = p.email && !/^\S+@\S+\.\S+$/.test(email) ? 'Enter a valid email.' : 'Password must be at least 6 characters.'; renderHome(); return false; } return true; }
    if (kind === 'save') { if (!need({ email: 1, pw: 1 })) return; A.busy = true; A.msg = ''; renderHome();
      ac.save(email, pw).then(function () { A.busy = false; A.pw = ''; A.msg = ac.isGuest() ? 'Check your email and click the confirmation link to finish saving your account.' : 'Account saved.'; renderHome(); }).catch(fail); }
    else if (kind === 'in') { if (!need({ email: 1, pw: 1 })) return; A.busy = true; A.msg = ''; renderHome();
      ac.signIn(email, pw).then(function () { location.reload(); }).catch(fail); }
    else if (kind === 'forgot') { if (!need({ email: 1 })) return; A.msg = ''; ac.reset(email).then(function () { A.msg = 'If that email has an account, a reset link is on its way.'; renderHome(); }).catch(fail); }
    else if (kind === 'setpw') { if (!need({ pw: 1 })) return; A.busy = true; ac.setPassword(pw).then(function () { A.busy = false; A.mode = 'idle'; A.pw = ''; A.msg = 'Password updated.'; history.replaceState(null, '', location.pathname); renderHome(); }).catch(fail); }
    else if (kind === 'out') { ac.signOut().then(function () { location.reload(); }); }
  }

  function dockHTML(c) {
    var ds = c.ds, me = c.me, w = ds.week, l = c.league, live = l.clock === 'live', now = NOW(), creator = l.createdBy === uid;
    var txt = '', btn = '';
    if (ds.waiting) txt = 'Waiting for at least 2 managers (no bots in this game).';
    else if (!me) {
      var st = leagueStatus(l, c.teams);
      if (st.locked || st.full) txt = st.full ? 'This game is full.' : 'This game has started.';
      else { txt = 'Join to build a team.'; btn = '<button class="btn go big" data-act="joinhere">Join game</button>'; }
    } else if (ds.phase === 'done') txt = ds.game === 'survival' ? 'Survival complete.' : 'Season complete.';
    else if (me.out != null) txt = 'You were eliminated in week ' + (me.out + 1) + '. You can keep watching.';
    else if (ds.lobby) {
      if (creator) { txt = 'Everyone can plan on their draft board now. Open the market when your managers are here.'; btn = '<button class="btn go big" data-act="startdraft">Open the market</button>'; }
      else txt = 'Waiting for the host to open the market. Plan your team on your draft board.';
    }
    else if (ds.phase === 'draft') {
      var d = ds.draft;
      if (!d.started) {
        if (creator) { txt = 'Start the draft when your managers are here.' + (live ? ' It auto-drafts at ' + fmtDate(meta.lock[ds.start]) + ' if not started.' : ''); btn = '<button class="btn go big" data-act="startdraft">Start draft</button>'; }
        else txt = 'Waiting for the creator to start the draft.';
      } else txt = 'Draft in progress: ' + (d.onClock === me.idx ? 'YOU are on the clock.' : esc(ds.teams[d.onClock].name) + ' is picking.');
    } else if (ds.phase === 'pending') txt = 'Week ' + (w + 1) + ' is locked. ' + (w < eng.lastWeek ? 'Settling scores...' : 'Games in progress; the market reopens once the week\'s scores are in.');
    else if (live) {
      txt = (w === ds.start ? 'Season' : 'Week ' + (w + 1) + ' shopping') + ' locks in ' + fmtLeft(ds.lockAt - now) + ' (' + fmtDate(ds.lockAt) + ').';
      var empty = lineupOf(me).filter(function (x) { return x == null; }).length;
      if (empty) txt += ' ' + empty + ' starter slot' + (empty > 1 ? 's' : '') + ' empty.';
    } else if (creator) {
      var can = w < eng.lastWeek;
      txt = can ? (w === ds.start ? (ds.coinsOn ? 'Draft your team, then kick off.' : 'Set your lineup, then kick off.') : 'Upgrade your roster, then play the week.') : 'Week ' + (w + 1) + ' data is not in yet. Come back after the next data refresh.';
      btn = '<button class="btn go big" data-act="advance"' + (can ? '' : ' disabled') + '>' + (w === ds.start ? 'Kick off week ' : 'Play week ') + (w + 1) + ' &rarr;</button>';
    } else txt = 'Waiting for the creator to play week ' + (w + 1) + '.';
    return '<div class="dock"><div class="wrap"><span class="warn">' + txt + '</span>' + btn + '</div></div>';
  }

  function renderLeague() {
    var c = S.cur; document.body.dataset.view = c.me ? S.view : 'league';
    if (S.modal && S.modal.type === 'joinconfirm') S.modal = null;
    if (!c.league || !c.ds) {
      setChips('');
      $('app').innerHTML = '<p style="padding:40px 0;color:var(--muted)">' + (c.err ? esc(c.err) : c.timeout ? 'Can\'t reach this game yet. It may be offline or the code is wrong.' : 'Loading game&hellip;') + '</p><button class="btn" data-act="home">Back</button>';
      $('dock').innerHTML = ''; return;
    }
    if (c.league.game === 'survival') { renderSurvivor(c); return; }
    var ds = c.ds, me = c.me, w = ds.week;
    if (!$('p-team')) {
      $('app').innerHTML = '<div class="crumbs"><button class="btn" data-act="home">&larr; Games</button><b id="lname-h"></b></div><nav class="tabs" role="tablist" id="tabs"></nav>' +
        '<div class="grid"><section class="panel" id="p-team"></section><section class="panel" id="p-market"></section><section class="panel" id="p-league"></section></div>';
    }
    $('lname-h').textContent = c.league.name;
    var chip = ds.phase === 'done' ? 'Complete' : ds.phase === 'draft' ? 'Draft' : (w === ds.start && ds.phase === 'open' && ds.game !== 'survival' && !ds.coinsOn ? 'Pre-season' : (w === ds.start && ds.coinsOn && ds.phase === 'open' ? 'Draft' : 'Week <b>' + (w + 1) + '</b>')) + (ds.phase === 'pending' ? ' &middot; locked' : '');
    setChips('<span class="chip">' + chip + '</span>' + (me && ds.coinsOn ? '<span class="chip gold">' + coin() + '<b>' + me.coins + '</b></span>' : ''));
    var tabs = me ? [['team', 'My team'], ['market', ds.coinsOn ? 'Market' : 'Players'], ['league', 'League']] : [['league', 'League']];
    $('tabs').innerHTML = tabs.map(function (t) {
      return '<button class="tab" role="tab" data-act="view" data-v="' + t[0] + '" aria-selected="' + ((me ? S.view : 'league') === t[0]) + '">' + t[1] + '</button>';
    }).join('');
    $('p-team').innerHTML = me ? teamHTML(c) : '';
    $('p-market').innerHTML = '';
    if (me) renderMarket();
    $('p-league').innerHTML = leagueHTML(c);
    $('dock').innerHTML = dockHTML(c);
    renderModal();
  }

  // ---- team panel
  function playerRow(id, w) {
    var p = P[id];
    return '<div class="pn">' + pill(p.p) + esc(p.n) + (eng.isBye(p, w) ? '<span class="tag out">BYE</span>' : '') + '</div><div class="ps">' + esc(p.t) + ' &middot; ' + statLine(p, w) + '</div>';
  }
  function draftHTML(c) {
    var ds = c.ds, d = ds.draft, l = c.league; if (!d) return '';
    var h = '<div class="card"><h2>Draft room<small>snake &middot; ' + d.secs + 's per pick</small></h2>';
    if (!d.started) h += '<p class="hint" style="margin:0">The draft has not started. ' + (l.createdBy === uid ? 'Press &ldquo;Start draft&rdquo; below when your managers are here.' : 'The creator starts it.') + ' Bots fill empty seats' + (l.bots === false ? ' (turned off in this game)' : '') + '.</p>';
    else if (!d.done) {
      var on = ds.teams[d.onClock], rnd = Math.floor(d.picks.length / ds.N) + 1;
      h += '<div class="clockrow"><div><small>Round ' + rnd + ' &middot; pick ' + (d.picks.length + 1) + ' of ' + d.total + '</small><div class="nm">' + (c.me && d.onClock === c.me.idx ? 'You are on the clock' : esc(on.name) + ' is on the clock') + '</div></div><div class="pj" id="clock" data-end="' + d.clockEnd + '">' + fmtClock(d.clockEnd - NOW()) + '</div></div>';
      var upcoming = d.order.slice(d.picks.length, d.picks.length + 6).map(function (i, k) { return (k ? '' : '<b>') + esc(ds.teams[i].name) + (k ? '' : '</b>'); }).join(' &rarr; ');
      h += '<p class="hint">Up next: ' + upcoming + '</p>' + (c.me && d.onClock === c.me.idx ? '<p class="hint" style="color:var(--gold)">You have ' + d.secs + ' seconds. If you do not pick in time, you forfeit this pick and the draft moves on.</p>' : '');
      if (d.picks.length) h += '<p class="hint">Last picks: ' + d.picks.slice(-4).reverse().map(function (p) { return p.forfeit ? esc(ds.teams[p.idx].name) + ' ran out of time and forfeited' : esc(P[p.id].n) + ' (' + esc(ds.teams[p.idx].name) + (p.auto ? ', auto' : '') + ')'; }).join('; ') + '</p>';
    } else h += '<p class="hint" style="margin:0">Draft complete. Add or drop free agents from the Players tab until the week locks.</p>';
    return h + '</div>';
  }

  // ---------------------------------------------------------------- private draft board
  function boardOn(c) { var g = c.league && c.league.game; return !!(c.me && c.ds && (g === 'acers' || (g === 'traditional' && c.ds.draft && !c.ds.draft.done))); }
  function boardSave(c, ids) { c.board = ids; store.putBoard(c.lid, ids); }
  function boardHTML(c) {
    if (!boardOn(c)) return '';
    var ds = c.ds, d = ds.draft, me = c.me, myTurn = !!(d && d.started && d.onClock === me.idx), coins = ds.coinsOn, canBuy = ds.phase === 'open' && me.out == null && coins && !ds.lobby, full = me.roster.length >= eng.C.rosterMax, ids = c.board.filter(function (id) { return P[id]; });
    var firstOpen = ids.filter(function (id) { return ds.owner[id] == null; })[0];
    var cnt = {}; ids.forEach(function (id) { if (ds.owner[id] == null || ds.owner[id] === me.idx) cnt[P[id].p] = (cnt[P[id].p] || 0) + 1; });
    var h = '<div class="card"><h2>My draft board<small>private, only you see this</small></h2>';
    if (!ids.length) return h + (coins && !d ? '<p class="hint" style="margin-top:0">You have <b style="color:#fff">' + coin() + me.coins + '</b> to spend.</p>' : '') + '<p class="hint" style="margin:0">Plan your team ahead of time. Tap the star next to any player in the player list to add them here, then reorder them. ' + (c.league.game === 'traditional' ? 'The draft room works from this list when it is your turn.' : 'Buy straight from this list when you are ready.') + '</p></div>';
    h += '<p class="hint" style="margin-top:0">' + ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'].map(function (p) { return p + ' ' + (cnt[p] || 0); }).join(' &middot; ') + ' still on your board. Your lineup needs ' + SLOTS.join(' / ') + '.</p>';
    if (coins && !d) h += budgetHTML(c, ids);
    if (myTurn && firstOpen != null) h += '<div class="row-actions" style="margin-bottom:8px"><button class="btn go big" data-act="pick" data-id="' + firstOpen + '">Draft top of my board: ' + esc(P[firstOpen].n) + '</button></div>';
    h += ids.map(function (id, i) {
      var o = ds.owner[id], gone = o != null && o !== me.idx, mine = o === me.idx, p = P[id];
      return '<div class="mrow" style="grid-template-columns:22px minmax(0,1fr) auto' + '"><div class="ps">' + (i + 1) + '</div><div style="min-width:0"><div class="pn" style="' + (gone ? 'text-decoration:line-through;opacity:.55' : '') + '">' + pill(p.p) + esc(p.n) + '</div><div class="ps">' + esc(p.t) + ' &middot; ' + statLine(p, ds.week) + (gone ? ' &middot; <b>taken by ' + esc(ds.teams[o].name) + '</b>' : mine ? ' &middot; <b>yours</b>' : '') + '</div></div>' +
        '<div class="buy">' + (!gone && !mine && myTurn ? '<button class="btn go" data-act="pick" data-id="' + id + '">Draft</button>' : '') + (!gone && !mine && !d && coins ? '<span class="price">' + coin() + pr(p, ds.week) + '</span><button class="btn go" data-act="' + (full ? 'swap' : 'buy') + '" data-id="' + id + '"' + (canBuy && (full || pr(p, ds.week) <= me.coins) ? '' : ' disabled') + '>' + (full ? 'Swap in' : 'Buy') + '</button>' : '') +
        '<button class="btn" data-act="bup" data-id="' + id + '" aria-label="Move up"' + (i === 0 ? ' disabled' : '') + '>&uarr;</button><button class="btn" data-act="bdown" data-id="' + id + '" aria-label="Move down"' + (i === ids.length - 1 ? ' disabled' : '') + '>&darr;</button><button class="btn" data-act="brem" data-id="' + id + '" aria-label="Remove from board">&times;</button></div></div>';
    }).join('');
    return h + '</div>';
  }


  function hostCardHTML(c) {
    var ds = c.ds, l = c.league; if (l.createdBy !== uid) return '';
    if (ds.lobby) return '<div class="card" style="border-color:var(--green)"><h2>Host controls</h2><p class="hint" style="margin-top:0">Your managers can plan on their private draft boards until you open the market. Once it opens, everyone can buy, and if two managers go for the same player the earlier request wins.</p><button class="btn go big" data-act="startdraft">Open the market</button></div>';
    if (ds.draft && !ds.draft.started) return '<div class="card" style="border-color:var(--green)"><h2>Host controls</h2><p class="hint" style="margin-top:0">When your managers are here, start the draft. Each pick has a ' + ds.draft.secs + ' second clock.</p><button class="btn go big" data-act="startdraft">Start the draft</button></div>';
    return '';
  }
  function budgetHTML(c, ids) {
    var ds = c.ds, me = c.me, w = ds.week, room = Math.max(0, eng.C.rosterMax - me.roster.length);
    var picks = ids.filter(function (id) { return ds.owner[id] == null; }).slice(0, room);
    var cost = 0, virt = me.roster.slice(), taken = {};
    picks.forEach(function (id) { cost += pr(P[id], w); virt.push(id); });
    virt.forEach(function (id) { taken[id] = 1; });
    var lu = eng.bestLineup(virt, w), fill = 0, holes = 0, unfillable = 0;
    lu.forEach(function (id, i) {
      if (id != null) return;
      holes++; var best = null;
      P.forEach(function (p) { if (!taken[p.id] && ds.owner[p.id] == null && eng.fits(SLOTS[i], p.p) && !eng.isBye(p, w)) { var q = eng.price(p, w); if (best == null || q < best.q) best = { q: q, id: p.id }; } });
      if (best) { fill += best.q; taken[best.id] = 1; } else unfillable++;
    });
    var total = cost + fill, left = me.coins - total, ok = left >= 0 && !unfillable;
    return '<p class="hint" style="margin-top:0">Budget: you have <b style="color:#fff">' + coin() + me.coins + '</b>. Your board costs <b style="color:#fff">' + coin() + cost + '</b> (' + picks.length + ' available player' + (picks.length === 1 ? '' : 's') + '). ' +
      (holes ? 'Filling the ' + holes + ' other starting spot' + (holes > 1 ? 's' : '') + ' with the cheapest players would cost about <b style="color:#fff">' + coin() + fill + '</b>. ' : 'Your starting lineup would be full. ') +
      (ok ? '<b style="color:var(--green)">You can afford a full lineup with ' + coin() + left + ' left.</b>' : '<b style="color:var(--gold)">' + (left < 0 ? 'Over budget by ' + coin() + (-left) + '. Swap in cheaper players.' : 'Not enough players left to fill every spot.') + '</b>') + '</p>';
  }
  function teamModal(m) {
    var c = S.cur, ds = c.ds, t = ds.teams[m.idx], w = ds.week; if (!t) return '';
    var lu = lineupOf(t), inLu = {}; lu.forEach(function (id) { if (id != null) inLu[id] = 1; });
    function row(id, slot) { var p = P[id]; return '<div class="mrow" style="grid-template-columns:44px minmax(0,1fr) auto"><span class="slabel">' + slot + '</span><div style="min-width:0"><div class="pn">' + pill(p.p) + esc(p.n) + '</div><div class="ps">' + esc(p.t) + ' &middot; ' + statLine(p, w) + '</div></div><div class="stat"><b>' + f1(eng.form(p, w)) + '</b><br>form</div></div>'; }
    var h = SLOTS.map(function (s, i) { return lu[i] != null ? row(lu[i], s) : '<div class="slot empty"><span class="slabel">' + s + '</span><span>Empty</span></div>'; }).join('');
    var bench = t.roster.filter(function (id) { return !inLu[id]; });
    if (bench.length) h += '<div class="lab" style="margin-top:10px">Bench</div>' + bench.map(function (id) { return row(id, 'BN'); }).join('');
    return '<div class="shade"><div class="modal" role="dialog" aria-modal="true" aria-label="Team roster"><h2>' + esc(t.name) + '</h2><p class="hint" style="margin-top:0">' + (t.isHuman ? 'Manager' : 'AI team') + ' &middot; ' + rec(t) + ' &middot; ' + f1(t.pf) + ' PF</p>' + h +
      '<div class="row-actions" style="justify-content:flex-end"><button class="btn go" data-act="closemodal">Close</button></div></div></div>';
  }

  function matchupHTML(c) {
    var ds = c.ds, me = c.me, w = ds.week, lu = lineupOf(me);
    if (ds.game === 'survival') {
      var alive = ds.teams.filter(function (t) { return t.out == null; });
      var mine = projected(lu, w), rank = 1 + alive.filter(function (t) { return t !== me && projected(t.lineup.length ? t.lineup : eng.bestLineup(t.roster, w), w) > mine; }).length;
      return '<div class="card matchup"><h2>Survival &middot; week ' + (w + 1) + '<small>' + alive.length + ' teams left</small></h2><div class="vs" style="grid-template-columns:1fr"><div><div class="pj">' + f1(mine) + '</div><div class="nm">projected &middot; ' + ord(rank) + ' of ' + alive.length + '</div></div></div>' +
        '<div class="hint">The lowest score this week is eliminated. ' + (rank === alive.length && alive.length > 1 ? 'You are currently projected last. Upgrade your lineup!' : 'Stay above the cut line.') + '</div></div>';
    }
    var pair = ds.rounds[(w - ds.start) % ds.rounds.length].filter(function (p) { return p[0] === me.idx || p[1] === me.idx; })[0];
    var oi = pair[0] === me.idx ? pair[1] : pair[0];
    if (oi >= ds.N) return '<div class="card matchup"><h2>Week ' + (w + 1) + '<small>' + esc(me.name) + ' ' + rec(me) + '</small></h2><p class="hint" style="margin:0">Bye week: you score points but have no opponent.</p></div>';
    var opp = ds.teams[oi], theirsLu = opp.lineup.length ? opp.lineup : eng.bestLineup(opp.roster, w);
    var pm = projected(lu, w), pt = projected(theirsLu, w), pct = pm + pt > 0 ? Math.round(100 * pm / (pm + pt)) : 50;
    return '<div class="card matchup"><h2>' + (w === ds.start && ds.coinsOn ? 'Draft day' : 'Week ' + (w + 1) + ' matchup') + '<small>' + esc(me.name) + ' ' + rec(me) + '</small></h2>' +
      '<div class="vs"><div><div class="nm">' + esc(me.name) + '</div><div class="pj">' + f1(pm) + '</div></div><div class="mid">vs</div><div><div class="nm">' + esc(opp.name) + '</div><div class="pj">' + f1(pt) + '</div></div></div>' +
      '<div class="bar"><i style="width:' + pct + '%"></i></div><div class="hint">Projected from recent form. ' + esc(opp.name) + ' (' + rec(opp) + ')' + (opp.isHuman ? ' is another manager.' : ' is an AI bot.') + (w === ds.start && !opp.roster.length && ds.coinsOn ? ' Bots draft when the season locks.' : '') + '</div></div>';
  }
  function teamHTML(c) {
    var ds = c.ds, me = c.me, w = ds.week, lu = lineupOf(me), open = ds.phase === 'open' && me.out == null, h = '';
    if (ds.waiting) return '<div class="card"><h2>Waiting</h2><p class="hint" style="margin:0">This game has no bots, so it needs at least 2 managers. Share the invite code from the League tab.</p></div>';
    if (me.out != null) return '<div class="card" style="border-color:var(--red)"><h2>Eliminated</h2><p class="hint" style="margin:0">You were eliminated in week ' + (me.out + 1) + ' with ' + f1(me.pf) + ' total points. Your players went back to the pool.</p></div>';
    if (ds.game === 'traditional' && ds.phase === 'draft') h += hostCardHTML(c) + draftHTML(c) + boardHTML(c);
    else { h += matchupHTML(c); if (ds.game === 'traditional' && ds.draft && !ds.draft.done) h += draftHTML(c) + boardHTML(c); else if (ds.game === 'acers') h += hostCardHTML(c) + boardHTML(c); }
    var fails = ds.fails.filter(function (f) { return f.uid === uid && f.w === w; });
    if (fails.length) h += '<div class="card" style="border-color:var(--red)"><small>Rejected this week: ' + fails.map(function (f) { return esc((f.t === 'buy' ? 'adding ' : f.t === 'pick' ? 'drafting ' : 'dropping ') + (P[f.id] ? P[f.id].n : '?') + ' (' + f.reason + ')'); }).join('; ') + '</small></div>';

    h += '<div class="card"><h2>Starting lineup<small>' + (open ? 'tap two players to swap' : 'locked') + '</small></h2>';
    lu.forEach(function (id, i) {
      var sel = S.sel && S.sel.k === 'slot' && S.sel.i === i;
      if (id == null) {
        h += '<div class="slot empty' + (sel ? ' sel' : '') + '" data-act="slot" data-i="' + i + '" role="button" tabindex="0"><span class="slabel">' + SLOTS[i] + '</span><span>Empty &mdash; ' + (ds.phase === 'draft' ? 'draft ' : ds.coinsOn ? 'buy ' : 'add ') + (SLOTS[i] === 'FLEX' ? 'an RB, WR or TE' : 'a ' + SLOTS[i]) + '</span><span></span></div>';
      } else {
        h += '<div class="slot' + (sel ? ' sel' : '') + '" data-act="slot" data-i="' + i + '" role="button" tabindex="0"><span class="slabel">' + SLOTS[i] + '</span><div style="min-width:0">' + playerRow(id, w) + '</div>' +
          '<button class="btn sell" data-act="sell" data-id="' + id + '"' + (open ? '' : ' disabled') + '>' + (ds.coinsOn ? 'Sell ' + coin() + sp(P[id], w) : 'Drop') + '</button></div>';
      }
    });
    h += '<div class="row-actions"><label class="switch"><input type="checkbox" data-act="auto" ' + (me.auto ? 'checked' : '') + (open ? '' : ' disabled') + '> Auto-set best lineup every week</label></div></div>';
    var inLu = {}; lu.forEach(function (id) { if (id != null) inLu[id] = 1; });
    var bench = me.roster.filter(function (id) { return !inLu[id]; }), benchSize = eng.C.rosterMax - SLOTS.length;
    if (benchSize > 0 || bench.length) {
      h += '<div class="card"><h2>Bench<small>' + me.roster.length + '/' + eng.C.rosterMax + ' on roster</small></h2>';
      bench.forEach(function (id) {
        var sel = S.sel && S.sel.k === 'bench' && S.sel.id === id;
        h += '<div class="slot' + (sel ? ' sel' : '') + '" data-act="bench" data-id="' + id + '" role="button" tabindex="0"><span class="slabel">BN</span><div style="min-width:0">' + playerRow(id, w) + '</div>' +
          '<button class="btn sell" data-act="sell" data-id="' + id + '"' + (open ? '' : ' disabled') + '>' + (ds.coinsOn ? 'Sell ' + coin() + sp(P[id], w) : 'Drop') + '</button></div>';
      });
      for (var k = 0; k < Math.min(eng.C.rosterMax - me.roster.length, benchSize); k++) h += '<div class="slot empty"><span class="slabel">BN</span><span>Open roster spot</span><span></span></div>';
      h += '</div>';
    }
    var how = ds.coinsOn ? 'Starters score PPR fantasy points from real games (K and D/ST use standard scoring). Each week you earn <b>' + eng.C.ptsRate + ' coins per point</b> plus <b>' + eng.C.winBonus + '</b> for a ' + (ds.game === 'survival' ? 'survived week' : 'win') + (ds.game === 'survival' ? '' : ', <b>' + eng.C.tieBonus + '</b> for a tie or <b>' + eng.C.lossBonus + '</b> for a loss') + '. Selling returns <b>' + Math.round(eng.C.sellRate * 100) + '%</b> of the current price.' :
      'Starters score PPR fantasy points from real games (K and D/ST use standard scoring). Players are free to add and drop; first come, first served.';
    return h + '<details class="card"><summary><b>How scoring works</b></summary><p class="hint">' + how + ' Each player can be on only one team in the game: if two managers grab the same player, the earlier action wins.</p></details>';
  }

  // ---- market
  function renderMarket() {
    var f = S.f, ds = S.cur.ds;
    var seg2 = ['ALL', 'QB', 'RB', 'WR', 'TE', 'K', 'DEF'].map(function (p) { return '<button data-act="pos" data-p="' + p + '" aria-pressed="' + (f.pos === p) + '">' + p + '</button>'; }).join('');
    function opt(v, t) { return '<option value="' + v + '"' + (f.sort === v ? ' selected' : '') + '>' + t + '</option>'; }
    var open = ds.phase === 'open';
    $('p-market').innerHTML = '<div class="card"><h2>' + (ds.coinsOn ? 'Player market' : 'Players') + '<small>' + (ds.phase === 'draft' ? 'draft board' : open ? (ds.coinsOn ? 'prices update weekly' : 'free agents') : 'market closed') + '</small></h2>' +
      (ds.phase === 'draft' ? draftHTML(S.cur) : '') +
      '<div class="filters"><div class="seg" role="group" aria-label="Position">' + seg2 + '</div>' +
      '<input type="search" id="mq" placeholder="Search name or team" value="' + esc(f.q) + '" aria-label="Search players">' +
      '<select id="msort" aria-label="Sort">' + opt('ppg', 'Best players') + (ds.coinsOn ? opt('value', 'Best value') + opt('price', 'Price') : '') + opt('form', 'Hot right now') + '</select>' +
      (ds.coinsOn ? '<label class="switch"><input type="checkbox" id="maff" ' + (f.afford ? 'checked' : '') + '> Affordable</label>' : '') +
      '<label class="switch"><input type="checkbox" id="mtaken" ' + (f.hideTaken ? 'checked' : '') + '> Hide taken</label></div><div id="mlist"></div></div>';
    renderMarketList();
  }
  function renderMarketList() {
    var c = S.cur, ds = c.ds, me = c.me, f = S.f, w = ds.week, q = f.q.trim().toLowerCase(), open = ds.phase === 'open' && me.out == null && !ds.lobby;
    var drafting = ds.phase === 'draft' && ds.draft && ds.draft.started, myTurn = drafting && ds.draft.onClock === me.idx;
    var full = me.roster.length >= eng.C.rosterMax, coinsOn = ds.coinsOn, starOn = boardOn(c);
    var rows = P.filter(function (p) {
      if (f.pos !== 'ALL' && p.p !== f.pos) return false;
      if (q && (p.n + ' ' + p.t).toLowerCase().indexOf(q) < 0) return false;
      var o = ds.owner[p.id];
      if (o != null && o !== me.idx && f.hideTaken) return false;
      if (coinsOn && f.afford && o == null && eng.price(p, w) > me.coins + (full ? 80 : 0)) return false;
      return true;
    });
    var key = {
      price: function (p) { return eng.price(p, w); }, ppg: function (p) { return eng.effPpg(p, w) - eng.REPL[p.p]; }, form: function (p) { return eng.form(p, w); },
      value: function (p) { return (eng.form(p, w) - eng.REPL[p.p] + 2) / eng.price(p, w); }
    }[coinsOn || (f.sort !== 'value' && f.sort !== 'price') ? f.sort : 'ppg'];
    rows.sort(function (a, b) { return key(b) - key(a); });
    var total = rows.length; rows = rows.slice(0, f.limit);
    var html = rows.map(function (p) {
      var price = pr(p, w), o = ds.owner[p.id], mineOwn = o === me.idx, taken = o != null && !mineOwn, afford = price <= me.coins;
      var btn;
      if (mineOwn) btn = '<button class="btn" disabled>Yours</button>';
      else if (taken) btn = '<button class="btn" disabled title="Owned by ' + esc(ds.teams[o].name) + '">Taken</button>';
      else if (drafting) btn = '<button class="btn go" data-act="pick" data-id="' + p.id + '"' + (myTurn ? '' : ' disabled') + '>Draft</button>';
      else if (full) btn = '<button class="btn" data-act="swap" data-id="' + p.id + '"' + (open ? '' : ' disabled') + '>' + (coinsOn ? 'Swap in' : 'Add / drop') + '</button>';
      else btn = '<button class="btn go" data-act="buy" data-id="' + p.id + '"' + (open && afford ? '' : ' disabled') + '>' + (coinsOn ? 'Buy' : 'Add') + '</button>';
      return '<div class="mrow"><div style="min-width:0"><div class="pn">' + pill(p.p) + esc(p.n) + (p.rk ? '<span class="tag new">NEW</span>' : '') + (eng.isBye(p, w) ? '<span class="tag out">BYE</span>' : '') + '</div>' +
        '<div class="ps">' + esc(p.t) + ' &middot; ' + statLine(p, w) + (taken ? ' &middot; <b>' + esc(ds.teams[o].name) + '</b>' : '') + '</div></div>' +
        '<div class="stat hide-s"><b>' + f1(eng.form(p, w)) + '</b><br>form</div>' +
        '<div class="buy">' + (starOn && !mineOwn ? '<button class="btn' + (c.board.indexOf(p.id) >= 0 ? ' go' : '') + '" data-act="bstar" data-id="' + p.id + '" aria-label="Add to my draft board" aria-pressed="' + (c.board.indexOf(p.id) >= 0) + '">' + (c.board.indexOf(p.id) >= 0 ? '&#9733;' : '&#9734;') + '</button>' : '') + (coinsOn ? '<span class="price' + (afford || o != null ? '' : ' no') + '">' + coin() + price + '</span>' : '') + btn + '</div></div>';
    }).join('');
    if (!rows.length) html = '<p class="hint">No players match. Try changing the filters.</p>';
    if (total > rows.length) html += '<button class="btn more" data-act="more">Show more (' + (total - rows.length) + ' left)</button>';
    $('mlist').innerHTML = html;
  }

  // ---- league panel
  function payoutHTML(c) {
    var l = c.league, ds = c.ds; if (!CASH_ENABLED || !l.cash || !l.cash.on) return '';
    var pay = League.payouts(l, ds), final = ds.phase === 'done';
    return '<div class="card"><h2>' + (final ? 'Final payouts' : 'Prize pool') + '<small>' + money(pay.fee) + ' entry</small></h2>' +
      '<p class="hint" style="margin-top:0">Pool: <b style="color:#fff">' + money(pay.pool) + '</b> = 80% of ' + ds.humans + ' real entr' + (ds.humans === 1 ? 'y' : 'ies') + '. AI teams pay nothing and win nothing.' + (final ? '' : ' Projected from current standings:') + '</p>' +
      '<table><tbody>' + pay.rows.map(function (r, i) { return '<tr' + (ds.teams[r.idx].uid === uid ? ' class="me"' : '') + '><td>' + (i + 1) + '</td><td>' + esc(r.name) + '</td><td>' + money(r.amount) + '</td></tr>'; }).join('') + '</tbody></table>' +
      '<p class="hint" style="color:var(--gold)">This app does not collect or send money. The creator settles fees and prizes outside the app.</p></div>';
  }

  // ---------------------------------------------------------------- Survivor (NFL pick'em)
  function pickTeam(wk, team) {
    var c = S.cur, doc = myDoc(); if (!doc || !c.me) return;
    if (c.me.out != null || c.ds.over) { toast('You are not in this week.'); return; }
    var a = { t: 'pick', w: wk, team: team };
    a.ts = Math.max(NOW(), lastTs + 1); lastTs = a.ts; a.n = doc.acts.length + 1;
    var next = Object.assign({}, doc, { acts: doc.acts.concat([a]) });
    c.teams = c.teams.filter(function (t) { return t.uid !== uid; }).concat([next]);
    recompute();
    var failed = c.ds.fails.filter(function (f) { return f.uid === uid && f.ts === a.ts; })[0];
    if (failed) { c.teams = c.teams.filter(function (t) { return t.uid !== uid; }).concat([doc]); recompute(); toast(failed.reason); render(); return; }
    store.putTeam(c.lid, next).catch(function (e) { if (S.cur === c) { c.teams = c.teams.filter(function (t) { return t.uid !== uid; }).concat([doc]); recompute(); render(); } toast('Could not save that pick: ' + ((e && e.message) || 'check your connection') + '. It was undone.'); });
  }
  function survPayoutHTML(c) {
    var l = c.league, ds = c.ds; if (!CASH_ENABLED || !l.cash || !l.cash.on) return '';
    var pay = Survivor.payouts(l, ds);
    return '<div class="card"><h2>' + (ds.over ? 'Final payouts' : 'Prize pool') + '<small>' + money(pay.fee) + ' entry</small></h2>' +
      '<p class="hint" style="margin-top:0">Pool: <b style="color:#fff">' + money(pay.pool) + '</b> = 80% of ' + ds.humans + ' real entr' + (ds.humans === 1 ? 'y' : 'ies') + '. The last real manager(s) standing split it. If no real manager survives to the end, the real managers who lasted longest split it. AI teams win nothing.</p>' +
      '<table><tbody>' + pay.rows.map(function (r) { return '<tr><td>' + esc(r.name) + (ds.over ? '' : ' (if the game ended now)') + '</td><td>' + money(r.amount) + '</td></tr>'; }).join('') + '</tbody></table>' +
      '<p class="hint" style="color:var(--gold)">This app does not collect or send money yet. The creator settles fees and prizes outside the app.</p></div>';
  }
  function renderSurvivor(c) {
    var ds = c.ds, me = c.me, l = c.league, live = l.clock === 'live', w = ds.week, now = NOW(), creator = l.createdBy === uid;
    document.body.dataset.view = 'league';
    setChips('<span class="chip">' + (ds.over ? 'Complete' : 'Week <b>' + (w + 1) + '</b>') + '</span>' + (me ? '<span class="chip ' + (me.out == null ? 'gold' : '') + '">' + (me.out == null ? 'Alive' : 'Out wk ' + (me.out + 1)) + '</span>' : ''));
    var alive = ds.teams.filter(function (t) { return t.out == null; }), h = '';
    var used = me ? me.used.slice() : [], myPick = me && me.picks[w];
    // pick card
    if (me && !ds.over && !ds.waiting && me.out == null) {
      var games = (meta.games[w] || []).slice();
      h += '<div class="card"><h2>Pick your team &middot; week ' + (w + 1) + '<small>' + alive.length + ' alive</small></h2>' +
        '<p class="hint" style="margin-top:0">Pick one team to win. You can change it until that game kicks off. Used teams are greyed out.' + (myPick ? ' Current pick: <b style="color:#fff">' + esc(myPick) + '</b>.' : ' <b style="color:var(--gold)">No pick yet. No pick means you are out.</b>') + '</p>' +
        '<div class="spick">' + games.map(function (g) {
          var started = live && g[2] <= now, done = g[3] != null && g[4] != null;
          function btn(t) {
            var isUsed = used.indexOf(t) >= 0 && t !== myPick, sel = myPick === t, dis = started || isUsed || (live ? false : false);
            return '<button class="btn ' + (sel ? 'go' : '') + '" data-act="spick" data-team="' + (sel ? '' : t) + '"' + (dis ? ' disabled' : '') + ' aria-pressed="' + sel + '">' + esc(t) + (isUsed ? ' &middot; used' : '') + '</button>';
          }
          return '<div class="mrow" style="grid-template-columns:minmax(0,1fr) auto auto"><div class="ps">' + (live ? fmtDate(g[2]) : '') + (done ? ' &middot; final ' + g[3] + '-' + g[4] : started ? ' &middot; in progress' : '') + '</div>' + btn(g[0]) + btn(g[1]) + '</div>';
        }).join('') + '</div></div>';
    } else if (me && me.out != null) {
      h += '<div class="card"><h2>You are out<small>week ' + (me.out + 1) + '</small></h2><p class="hint" style="margin:0">' + esc(me.reason) + '. You can keep watching.</p></div>';
    } else if (ds.over && me) {
      h += '<div class="card"><h2>' + (me.out == null ? 'You survived!' : 'Game over') + '</h2><p class="hint" style="margin:0">' + (ds.winners.length ? 'Winner' + (ds.winners.length > 1 ? 's' : '') + ': ' + ds.winners.map(function (i) { return esc(ds.teams[i].name); }).join(', ') : '') + '</p></div>';
    }
    // my path
    if (me) {
      var path = Object.keys(me.picks).map(Number).sort(function (a, b) { return a - b; }).map(function (k) {
        var r = ds.results.filter(function (x) { return x.w === k; })[0], row = r && r.rows.filter(function (z) { return z.idx === me.idx; })[0];
        return '<span class="tag ' + (row ? (row.res === 'W' ? '' : 'out') : '') + '">W' + (k + 1) + ' ' + esc(me.picks[k]) + (row ? ' ' + row.res : '') + '</span>';
      }).join(' ');
      h += '<div class="card"><h2>Your picks</h2><p class="hint" style="margin:0">' + (path || 'None yet.') + '</p></div>';
    }
    // standings
    var sorted = ds.teams.slice().sort(function (a, b) { return ((b.out == null ? 99 : b.out) - (a.out == null ? 99 : a.out)) || a.idx - b.idx; });
    h += '<div class="card"><h2>Standings<small>' + alive.length + ' of ' + ds.teams.length + ' alive</small></h2><table><thead><tr><th>Team</th><th>Status</th><th>This week</th></tr></thead><tbody>' +
      sorted.map(function (t) {
        var pk = t.picks[w], vis = !t.isHuman || t.uid === uid || (live && pk && ds.games[w][pk] && ds.games[w][pk].kick <= now) || ds.over || !(w >= 0 && !(ds.results.some(function (r) { return r.w === w; })));
        return '<tr' + (t.uid === uid ? ' class="me"' : '') + '><td>' + esc(t.name) + '</td><td>' + (t.out == null ? 'Alive' : 'Out wk ' + (t.out + 1) + ' (' + esc(t.reason) + ')') + '</td><td>' + (t.out == null ? (pk ? (vis ? esc(pk) : 'picked') : '-') : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
    // week by week
    if (ds.results.length) h += '<div class="card"><h2>Results</h2>' + ds.results.slice().reverse().map(function (r) {
      return '<p class="hint" style="margin:0 0 6px"><b style="color:#fff">Week ' + (r.w + 1) + '</b>: ' + (r.co ? 'everyone lost, so all remaining managers advance and share the win. ' : r.out.length ? 'out: ' + r.out.map(function (i) { return esc(ds.teams[i].name); }).join(', ') + '.' : 'nobody out.') + '</p>';
    }).join('') + '</div>';
    h += survPayoutHTML(c);
    h += '<div class="card"><h2>Game info</h2><p class="hint" style="margin-top:0">' + termChips(l) + '</p><p class="hint">Invite code <b style="color:#fff">' + esc(l.code) + '</b> <button class="btn" data-act="copy">Copy invite link</button></p>' +
      '<p class="hint">Rules: one team per week, each team once per season. A loss, a tie or a missing pick eliminates you. If every manager left would be eliminated in the same week, they all advance and share the win.</p></div>';
    $('app').innerHTML = '<div class="crumbs"><button class="btn" data-act="home">&larr; Games</button><b>' + esc(l.name) + '</b></div><div style="max-width:760px;margin:0 auto">' + h + '</div>';
    // dock
    var txt = '', btn = '';
    if (ds.waiting) txt = 'Waiting for at least 2 managers (no bots in this game).';
    else if (!me) { var st = leagueStatus(l, c.teams); if (st.locked || st.full) txt = st.full ? 'This game is full.' : 'This game has started.'; else { txt = 'Join to start picking.'; btn = '<button class="btn go big" data-act="joinhere">Join game</button>'; } }
    else if (ds.over) txt = 'Survivor complete.';
    else if (!live) {
      if (creator && w < meta.lastWeek) { txt = me.out != null ? 'Play the next week when ready.' : 'Make your pick, then play the week.'; btn = '<button class="btn go big" data-act="advance">Play week ' + (w + 1) + '</button>'; }
      else txt = creator ? 'Week ' + (w + 1) + ' unlocks when its scores arrive.' : 'The creator plays each week.';
    } else txt = ds.phase === 'pending' ? 'Week ' + (w + 1) + ' is underway. Results settle when every game is final.' : 'Picks lock at each game\'s kickoff.';
    $('dock').innerHTML = '<div class="dock"><div class="wrap"><span class="warn">' + txt + '</span>' + btn + '</div></div>';
    renderModal();
  }

  function leagueHTML(c) {
    var ds = c.ds, l = c.league, live = l.clock === 'live', h = '';
    if (ds.phase === 'done' && c.me) {
      var st = League.standings(ds), rank = st.indexOf(c.me) + 1, me = c.me;
      var k = Math.max(1, Math.min(3, me.hist.length));
      var early = me.hist.slice(0, 3).reduce(function (a, x) { return a + x.pts; }, 0) / k, late = me.hist.slice(-3).reduce(function (a, x) { return a + x.pts; }, 0) / k;
      h += '<div class="card"><h2>' + (ds.game === 'survival' ? (rank === 1 ? 'You survived!' : 'Survival complete') : 'Season complete') + '<small>' + ord(rank) + ' of ' + ds.teams.length + '</small></h2><div class="kpis"><div class="kpi"><b>' + f1(early) + '</b><small>avg pts, first 3 wks</small></div><div class="kpi"><b>' + f1(late) + '</b><small>avg pts, last 3 wks</small></div><div class="kpi"><b>' + (ds.game === 'survival' ? (me.out == null ? 'Alive' : 'Out wk ' + (me.out + 1)) : rec(me)) + '</b><small>' + (ds.game === 'survival' ? 'status' : 'record') + '</small></div></div></div>';
    }
    h += payoutHTML(c);
    h += '<div class="card"><h2>Standings<small>' + esc(l.name) + '</small></h2>' + (ds.teams.length ? standingsHTML(ds) : '') + '</div>';
    h += '<div class="card"><h2>Points per week</h2>' + chartSVG(ds) + '</div>';
    if (ds.results.length) { var last = ds.results[ds.results.length - 1]; h += '<div class="card"><h2>Week ' + (last.w + 1) + ' scores</h2>' + gamesHTML(last, ds) + '</div>'; }
    var humans = c.teams.slice().sort(function (a, b) { return a.joinedAt - b.joinedAt; });
    h += '<div class="card"><h2>Game info</h2><p class="hint" style="margin-top:0">' + termChips(l) + '</p>' +
      '<p class="hint">Invite code <b style="color:#fff;font-size:18px;letter-spacing:.1em">' + esc(l.code) + '</b> &nbsp;<button class="btn" data-act="copy">Copy invite link</button></p>' +
      '<p class="hint"><b>' + GAMES[l.game || 'acers'].name + ':</b> ' + GAMES[l.game || 'acers'].blurb + '</p>' +
      '<p class="hint">Roster: ' + slotsLabel(l) + '.</p>' +
      '<p class="hint">' + ds.humans + ' of ' + l.size + ' seats taken by managers' + (l.bots !== false && ds.humans < l.size ? '; ' + (l.size - ds.humans) + ' AI bot' + (l.size - ds.humans > 1 ? 's' : '') + ' will fill the rest when the season begins' : (l.bots === false ? '; no bots in this game' : '')) + '. Managers: ' + humans.slice(0, l.size).map(function (t) { return esc(t.name); }).join(', ') + '.</p>' +
      (live ? '<p class="hint">Each week locks at its first kickoff and reopens after the real scores are in.</p>' : '<p class="hint">The creator plays each week when ready. Weeks beyond ' + eng.lastWeek + ' unlock as live data arrives.</p>') + '</div>';
    if (!c.me && c.teams.some(function (t) { return t.uid === uid; })) h = '<div class="card" style="border-color:var(--red)">This game filled up before your team was counted.</div>' + h;
    return h;
  }

  // ---- modals
  function renderModal() {
    var m = S.modal, el = $('modal'), c = S.cur;
    if (!m) { el.innerHTML = ''; return; }
    if (m.type === 'team') { el.innerHTML = teamModal(m); return; }
    if (m.type === 'limit') {
      el.innerHTML = '<div class="shade"><div class="modal" role="dialog" aria-modal="true" aria-label="Game limit"><h2>Game limit reached</h2>' +
        '<p>Free accounts can be in ' + FREE_LIVE_LIMIT + ' live games at once. Premium ($4.99) lets you join as many games as you want and removes ads.</p>' +
        '<p class="hint" style="color:var(--gold)">Premium purchases are not available yet. Finish or leave a game to join another.</p>' +
        '<div class="row-actions" style="justify-content:flex-end"><button class="btn" data-act="closemodal">OK</button><button class="btn go" disabled>Premium (coming soon)</button></div></div></div>';
      return;
    }
    if (m.type === 'joinconfirm') {
      var l = m.league;
      el.innerHTML = '<div class="shade"><div class="modal" role="dialog" aria-modal="true" aria-label="Confirm cash game"><h2>Join ' + esc(l.name) + '</h2>' +
        '<p>This is a <b>cash game</b>. The entry fee is <b>' + money(l.cash.fee) + '</b>, and the prize pool is 80% of real managers\' entry fees, paid to the top three real managers.</p>' +
        '<p class="hint" style="color:var(--gold)">Acers-Fantasy Football does not take payments or send winnings. The game\'s creator collects fees and pays prizes outside the app. Only join if you agree with them directly, and only if paid fantasy games are legal where you live.</p>' +
        '<div class="row-actions" style="justify-content:flex-end"><button class="btn" data-act="closemodal">Cancel</button><button class="btn go" data-act="confirmjoin" data-lid="' + esc(m.lid) + '">I understand, join</button></div></div></div>';
      return;
    }
    if (!c || !c.me) { el.innerHTML = ''; return; }
    var ds = c.ds, me = c.me, w = ds.week;
    if (m.type === 'results') {
      var hist = me.hist[m.i], res = hist && ds.results.filter(function (r) { return r.w === hist.w; })[0];
      if (!hist || !res) { el.innerHTML = ''; return; }
      var lu = hist.lineup, top = lu.filter(function (x) { return x != null; }).sort(function (a, b) { return (P[b].g[hist.w] || 0) - (P[a].g[hist.w] || 0); })[0];
      var rank = League.standings(ds).indexOf(me) + 1, head, big;
      if (res.survival) {
        var out = hist.res === 'X', sorted = res.survival.slice().sort(function (a, b) { return b.pts - a.pts; }), place = sorted.map(function (r) { return r.idx; }).indexOf(me.idx) + 1;
        head = '<span class="result ' + (out ? 'L' : 'W') + '">' + (out ? 'Eliminated' : 'Survived') + '</span>';
        big = '<div class="big-score" style="grid-template-columns:1fr"><div><div class="s">' + f1(hist.pts) + '</div><div class="l">' + ord(place) + ' of ' + sorted.length + ' this week</div></div></div>';
      } else if (hist.res === 'B') {
        head = '<span class="result T">Bye</span>';
        big = '<div class="big-score" style="grid-template-columns:1fr"><div><div class="s">' + f1(hist.pts) + '</div><div class="l">no opponent this week</div></div></div>';
      } else {
        var opp = ds.teams[hist.opp];
        head = '<span class="result ' + hist.res + '">' + (hist.res === 'W' ? 'Win' : hist.res === 'L' ? 'Loss' : 'Tie') + '</span>';
        big = '<div class="big-score"><div><div class="s">' + f1(hist.pts) + '</div><div class="l">' + esc(me.name) + '</div></div><div class="l">vs</div><div><div class="s">' + f1(hist.oppPts) + '</div><div class="l">' + esc(opp.name) + '</div></div></div>';
      }
      var earnCard = ds.coinsOn ? '<div class="card" style="background:var(--panel2)"><b>+' + hist.earn + ' coins</b> <small>&nbsp;' + f1(hist.pts) + ' pts &times; ' + eng.C.ptsRate + ' = ' + Math.round(hist.pts * eng.C.ptsRate) + ', plus ' + (hist.earn - Math.round(hist.pts * eng.C.ptsRate)) + ' bonus</small><br><small>You have ' + me.coins + ' coins. ' + (ds.game === 'survival' ? '' : 'You are ' + ord(rank) + ' at ' + rec(me) + '.') + '</small></div>' :
        '<div class="card" style="background:var(--panel2)"><small>You are ' + ord(rank) + ' at ' + rec(me) + '.</small></div>';
      el.innerHTML = '<div class="shade"><div class="modal" role="dialog" aria-modal="true" aria-label="Week results"><h2>Week ' + (hist.w + 1) + ' ' + head + '</h2>' + big + earnCard +
        '<h3>Your lineup</h3>' + lu.map(function (id, i) {
          if (id == null) return '<div class="pl"><span>' + SLOTS[i] + ' &mdash; empty</span><b>0.0</b></div>';
          var v = P[id].g[hist.w];
          return '<div class="pl"><span>' + pill(P[id].p) + esc(P[id].n) + (id === top ? ' &#9733;' : '') + '</span><b>' + (v == null ? 'DNP' : f1(v)) + '</b></div>';
        }).join('') + '<h3 style="margin-top:14px">' + (res.survival ? 'This week\'s scores' : 'League scores') + '</h3>' + gamesHTML(res, ds) +
        '<div class="row-actions" style="justify-content:flex-end"><button class="btn go big" data-act="closeresults">Continue &rarr;</button></div></div></div>';
    } else if (m.type === 'drop') {
      var np = P[m.id], price = pr(np, w);
      var list = me.roster.slice().sort(function (a, b) { return (P[b].p === np.p) - (P[a].p === np.p) || eng.form(P[a], w) - eng.form(P[b], w); });
      el.innerHTML = '<div class="shade"><div class="modal" role="dialog" aria-modal="true" aria-label="Choose who to drop"><h2>' + (ds.coinsOn ? 'Swap in ' : 'Add ') + esc(np.n) + '</h2><p class="hint">Your roster is full. Pick who to ' + (ds.coinsOn ? 'sell' : 'drop') + '.' + (ds.coinsOn ? ' ' + esc(np.n) + ' costs ' + coin() + price + '; you have ' + coin() + me.coins + '.' : '') + '</p>' +
        list.map(function (id) {
          var net = price - sp(P[id], w), ok = net <= me.coins;
          return '<div class="mrow"><div style="min-width:0"><div class="pn">' + pill(P[id].p) + esc(P[id].n) + '</div><div class="ps">' + statLine(P[id], w) + '</div></div>' + (ds.coinsOn ? '<span class="stat">sells for<br><b>' + sp(P[id], w) + '</b></span>' : '<span></span>') +
            '<button class="btn' + (ok ? ' go' : '') + '" data-act="dropdo" data-drop="' + id + '"' + (ok ? '' : ' disabled') + '>' + (ds.coinsOn ? 'Net ' + coin() + net : 'Drop') + '</button></div>';
        }).join('') + '<div class="row-actions" style="justify-content:flex-end"><button class="btn" data-act="closemodal">Cancel</button></div></div></div>';
    }
  }

  // ---------------------------------------------------------------- events
  function clickSlot(i) {
    var me = S.cur.me, lu = lineupOf(me), sel = S.sel;
    if (S.cur.ds.phase !== 'open' && !(S.cur.ds.phase === 'draft')) return;
    if (!sel) { S.sel = { k: 'slot', i: i }; return; }
    if (sel.k === 'slot' && sel.i === i) { S.sel = null; return; }
    var ok = false;
    if (sel.k === 'slot') {
      var a = lu[sel.i], b = lu[i];
      if ((a == null || eng.fits(SLOTS[i], P[a].p)) && (b == null || eng.fits(SLOTS[sel.i], P[b].p))) { lu[sel.i] = b; lu[i] = a; ok = true; }
    } else if (eng.fits(SLOTS[i], P[sel.id].p)) { lu[i] = sel.id; ok = true; }
    S.sel = null;
    if (ok) act({ t: 'lineup', lineup: lu }); else toast("Those positions can't swap");
  }
  function clickBench(id) {
    var me = S.cur.me, lu = lineupOf(me), sel = S.sel;
    if (sel && sel.k === 'slot') {
      if (eng.fits(SLOTS[sel.i], P[id].p)) { lu[sel.i] = id; S.sel = null; act({ t: 'lineup', lineup: lu }); }
      else { S.sel = null; toast(P[id].p + " can't play " + SLOTS[sel.i]); }
      return;
    }
    S.sel = sel && sel.k === 'bench' && sel.id === id ? null : { k: 'bench', id: id };
  }

  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]'); if (!el || el.tagName === 'INPUT') return;
    var a = el.dataset.act, id = el.dataset.id != null ? +el.dataset.id : null, h = S.home;
    if (S.screen === 'home') {
      if (['set', 'tab', 'create', 'joincode', 'joinpub'].indexOf(a) >= 0) syncForm();
      if (a === 'set') {
        var k = el.dataset.k, v = el.dataset.v;
        h.f[k] = (v === 'true' ? true : v === 'false' ? false : v); h.err = ''; renderHome(); return;
      }
      if (a === 'acct-mode') { S.home.acct.mode = el.dataset.m; S.home.acct.msg = ''; renderHome(); return; }
      if (/^acct-(save|in|forgot|setpw|out)$/.test(a)) { acctDo(a.slice(5)); return; }
      if (a === 'tab') { h.tab = el.dataset.t; h.err = ''; renderHome(); return; }
      if (a === 'create') { createLeague(); return; }
      if (a === 'joincode') { joinByCode(); return; }
      if (a === 'joinpub') { requestJoin(h.open[+el.dataset.i]); return; }
      if (a === 'confirmjoin') { doJoin(el.dataset.lid); return; }
      if (a === 'closemodal') { S.modal = null; renderHome(); return; }
      if (a === 'open') { openLeague(el.dataset.lid); return; }
    }
    if (a === 'home') { goHome(); return; }
    if (!S.cur) return;
    var c = S.cur;
    if (a === 'view') { S.view = el.dataset.v; S.sel = null; }
    else if (a === 'pos') { S.f.pos = el.dataset.p; S.f.limit = 50; renderMarket(); return; }
    else if (a === 'more') { S.f.limit += 50; renderMarketList(); return; }
    else if (a === 'slot') clickSlot(+el.dataset.i);
    else if (a === 'bench') clickBench(id);
    else if (a === 'sell') { e.stopPropagation(); S.sel = null; act({ t: 'sell', id: id }); }
    else if (a === 'buy') { S.sel = null; act({ t: 'buy', id: id }); }
    else if (a === 'pick') { act({ t: 'pick', id: id }); }
    else if (a === 'swap') S.modal = { type: 'drop', id: id };
    else if (a === 'dropdo') {
      var buyId = S.modal.id; S.modal = null; S.sel = null;
      if (act({ t: 'sell', id: +el.dataset.drop })) act({ t: 'buy', id: buyId });
    }
    else if (a === 'closemodal') S.modal = null;
    else if (a === 'closeresults') { try { localStorage.setItem(seenKey(), String(c.me.hist.length)); } catch (x) { /* ignore */ } S.modal = null; window.scrollTo(0, 0); }
    else if (a === 'joinhere') {
      var nm = (S.home.f.team || '').trim() || 'My Team', d = newTeamDoc(nm);
      store.putTeam(c.lid, d).then(function () { return store.addMine(c.lid); }).catch(function () { toast('Could not join.'); });
      c.teams = c.teams.concat([d]); recompute();
    }
    else if (a === 'startdraft') {
      if (c.league.createdBy !== uid || c.league.draftAt != null) return;
      var at = NOW(); c.league = Object.assign({}, c.league, { draftAt: at }); recompute();
      store.patchLeague(c.lid, { draftAt: at }).catch(function () { toast('Could not start the draft.'); });
    }
    else if (a === 'viewteam') { S.modal = { type: 'team', idx: +el.dataset.i }; renderModal(); return; }
    else if (a === 'bstar') { var bi = c.board.indexOf(id); boardSave(c, bi >= 0 ? c.board.filter(function (x) { return x !== id; }) : c.board.concat([id])); render(); }
    else if (a === 'bup' || a === 'bdown') { var bj = c.board.indexOf(id), bk = bj + (a === 'bup' ? -1 : 1); if (bj >= 0 && bk >= 0 && bk < c.board.length) { var nb = c.board.slice(); nb[bj] = nb[bk]; nb[bk] = id; boardSave(c, nb); render(); } }
    else if (a === 'brem') { boardSave(c, c.board.filter(function (x) { return x !== id; })); render(); }
    else if (a === 'spick') { pickTeam(c.ds.week, el.dataset.team || null); }
    else if (a === 'advance') {
      if (c.ds.phase !== 'open' || c.ds.week >= meta.lastWeek || c.ds.waiting) return;
      var prev = (c.league.adv || []).slice(-1)[0], adv = (c.league.adv || []).concat([Math.max(NOW(), prev == null ? 0 : prev + 1)]);
      c.league = Object.assign({}, c.league, { adv: adv }); recompute(); c.shownOnce = false;
      store.patchLeague(c.lid, { adv: adv }).catch(function () { toast('Could not play the week.'); });
      maybeShowResults();
    }
    else if (a === 'copy') {
      var link = location.href.split('#')[0] + '#join-' + c.league.code;
      try { navigator.clipboard.writeText(link).then(function () { toast('Invite link copied'); }, function () { toast('Code: ' + c.league.code); }); } catch (x) { toast('Code: ' + c.league.code); }
      return;
    }
    else return;
    render();
  });
  document.addEventListener('keydown', function (e) {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.getAttribute && e.target.getAttribute('role') === 'button') { e.preventDefault(); e.target.click(); }
  });
  document.addEventListener('input', function (e) {
    var t = e.target;
    if (t.id === 'acct-email') S.home.acct.email = t.value; else if (t.id === 'acct-pw') S.home.acct.pw = t.value;
    if (t.id === 'mq') { S.f.q = t.value; S.f.limit = 50; renderMarketList(); }
  });
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.id === 'msort') { S.f.sort = t.value; renderMarketList(); }
    else if (t.id === 'maff') { S.f.afford = t.checked; S.f.limit = 50; renderMarketList(); }
    else if (t.id === 'mtaken') { S.f.hideTaken = t.checked; S.f.limit = 50; renderMarketList(); }
    else if (t.dataset && t.dataset.act === 'auto') { S.sel = null; if (t.checked) act({ t: 'auto' }); else act({ t: 'lineup', lineup: lineupOf(S.cur.me) }); render(); }
    else if (S.screen === 'home' && /^f-/.test(t.id)) { syncForm(); if (t.id !== 'f-team' && t.id !== 'f-name') renderHome(); }
  });
  // clock: once a second during a draft; a full refresh every 30 seconds otherwise
  setInterval(function () {
    var c = S.cur; if (S.screen !== 'league' || !c || !c.league || S.modal) return;
    S.tickN++;
    if (c.ds && c.ds.phase === 'draft' && c.ds.draft) {
      var sig = c.ds.draft.picks.length + ':' + c.ds.draft.onClock + ':' + c.ds.draft.started;
      recompute();
      var d = c.ds.draft, sig2 = d && (d.picks.length + ':' + d.onClock + ':' + d.started);
      if (c.ds.phase !== 'draft' || sig !== sig2) renderLeague();
      else { var ck = $('clock'); if (ck) ck.textContent = fmtClock(+ck.dataset.end - NOW()); }
    } else if (S.tickN % 30 === 0) { recompute(); renderLeague(); }
  }, 1000);

  // ---------------------------------------------------------------- boot
  function boot() {
    Promise.all([fetch('players.json').then(function (r) { return r.json(); }), fetch('meta.json').then(function (r) { return r.json(); }), Store.open()]).then(function (r) {
      P = r[0]; meta = r[1]; store = r[2]; uid = store.uid;
      eng = eng0 = GameEngine.create(P, meta); SLOTS = eng.SLOTS;
      var m = /#join-([A-Za-z0-9]+)/.exec(location.hash);
      if (m) { S.home.code = m[1].toUpperCase(); S.home.tab = 'join'; }
      S.home.f.clock = liveStart() != null ? 'live' : 'practice';
      if (window.__recovery && store.account) S.home.acct.mode = 'newpw';
      S.screen = 'home'; loadHome(); render();
    }).catch(function (e) {
      $('app').innerHTML = '<p style="padding:40px 0;color:var(--red)">Could not load the game data. Please reload the page.</p>';
      if (window.console) console.error(e);
    });
  }
  boot();
})();

window.addEventListener('error', function (e) { var m = document.getElementById('app'); if (m && /Loading players/.test(m.textContent)) m.innerHTML = '<p style="padding:40px 0;color:#ff6b6b">Startup error: ' + String(e.message).replace(/</g, '&lt;') + ' (' + String(e.filename || '').split('/').pop() + ':' + e.lineno + ')</p>'; });
