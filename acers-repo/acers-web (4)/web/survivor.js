/* Acers Draft - NFL Survivor (pick'em) rules. Not fantasy football: each week every manager still alive picks one real
 * NFL team to win. Win and you advance. Lose, tie, or forget to pick and you're out. You can use each team only once
 * all season. Last manager standing wins; if everyone left would be knocked out in the same week, they all share the win.
 *
 * Like league.js this is a pure, deterministic replay: each manager stores only their own pick actions
 *   {t:'pick', w: weekIndex, team:'KC', ts, n}   (team = null clears the pick)
 * and every device derives the same league from meta.games (schedule + final scores).
 *   meta.games[w] = [[away, home, kickoffMs, awayScore|null, homeScore|null], ...]
 */
(function (root) {
  var L0 = root.League || (typeof require === 'function' ? require('./league.js') : null);

  function derive(inp, cache) {
    var meta = inp.meta, L = inp.league, now = inp.now, humansIn = inp.teams || [];
    var live = L.clock === 'live', botsOn = L.bots !== false, start = L.startWeek | 0, size = L.size || 12;
    var adv = L.adv || [], W = meta.weeks;
    var humans = humansIn.slice().sort(function (a, b) { return (a.joinedAt - b.joinedAt) || (a.uid < b.uid ? -1 : 1); }).slice(0, size);
    var N = botsOn ? size : humans.length;
    var S = { game: 'survival', teams: [], results: [], fails: [], winners: [], over: false, waiting: false, week: start, phase: 'open', games: {}, size: N };
    if (!botsOn && humans.length < 2) S.waiting = true;

    var names = L0.BOT_NAMES.slice();
    for (var i = 0; i < N; i++) {
      var h = humans[i];
      S.teams.push(h ? { idx: i, uid: h.uid, name: h.name, isHuman: true, out: null, reason: '', picks: {}, used: [] }
        : { idx: i, uid: 'bot' + i, name: names[(i - humans.length + ((L.seed | 0) % 7 + 7)) % names.length] + ' AI', isHuman: false, out: null, reason: '', picks: {}, used: [] });
    }

    // ---- schedule lookups
    var gm = [];
    for (var w = 0; w < W; w++) {
      var byTeam = {};
      (meta.games[w] || []).forEach(function (g) {
        var done = g[3] != null && g[4] != null;
        byTeam[g[0]] = { opp: g[1], home: false, kick: g[2], pf: g[3], pa: g[4], done: done };
        byTeam[g[1]] = { opp: g[0], home: true, kick: g[2], pf: g[4], pa: g[3], done: done };
      });
      gm.push(byTeam);
    }
    S.games = gm;
    function weekDone(wk) { var g = meta.games[wk] || []; return g.length > 0 && g.every(function (x) { return x[3] != null && x[4] != null; }); }
    function resolvable(wk) { return live ? weekDone(wk) : (wk < start + adv.length && weekDone(wk)); }
    var openW = start; while (openW < W && resolvable(openW)) openW++;     // first unresolved week
    
    // ---- replay human picks in global order
    var items = [];
    humans.forEach(function (h, k) {
      (h.acts || []).forEach(function (a) { if (a && a.t === 'pick') items.push({ ts: a.ts, uid: h.uid, n: a.n | 0, idx: k, a: a }); });
    });
    items.sort(function (a, b) { return (a.ts - b.ts) || (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0) || (a.n - b.n); });
    items.forEach(function (m) {
      var T = S.teams[m.idx], a = m.a, wk = a.w | 0, tm = a.team, why = null;
      var cur = T.picks[wk];
      if (wk < start || wk >= W) why = 'Not a game week';
      else if (!live && !(m.ts >= (wk > start ? (adv[wk - start - 1] || Infinity) : -Infinity) && m.ts < (adv[wk - start] == null ? Infinity : adv[wk - start]))) why = 'That week is not open';
      else if (live && wk < openW) why = 'That week is already settled';
      else if (cur && gm[wk][cur] && live && gm[wk][cur].kick <= m.ts) why = 'Your pick is locked (game started)';
      else if (tm) {
        var g = gm[wk][tm];
        if (!g) why = tm + ' is not playing that week';
        else if (live && g.kick <= m.ts) why = tm + ' game has started';
        else if (Object.keys(T.picks).some(function (k) { return +k !== wk && T.picks[k] === tm; })) why = 'Already used ' + tm;
      }
      if (why) S.fails.push({ idx: m.idx, uid: m.uid, w: wk, ts: m.ts, team: tm, reason: why });
      else if (tm) T.picks[wk] = tm; else delete T.picks[wk];
    });

    // ---- resolve weeks in order
    function strength(team, wk) {          // win% through the weeks before wk, 0.5 when unknown
      var w2 = 0, g2 = 0;
      for (var x = 0; x < wk; x++) { var r = gm[x][team]; if (r && r.done) { g2++; w2 += r.pf > r.pa ? 1 : r.pf === r.pa ? 0.5 : 0; } }
      return (w2 + 2) / (g2 + 4);
    }
    function botPick(T, wk) {
      var rng = L0.mkRng((L.seed | 0) ^ Math.imul(wk + 1, 7919) ^ Math.imul(T.idx + 1, 104729));
      var best = null, bs = -1;
      Object.keys(gm[wk]).sort().forEach(function (t) {
        if (T.used.indexOf(t) >= 0) return;
        var sc = strength(t, wk) * 0.7 + (gm[wk][t].home ? 0.06 : 0) + (1 - strength(gm[wk][t].opp, wk)) * 0.3 + rng() * 0.25;
        if (sc > bs) { bs = sc; best = t; }
      });
      return best;
    }
    var wk2;
    for (wk2 = start; wk2 < W; wk2++) {
      if (S.waiting || !resolvable(wk2)) break;
      var alive = S.teams.filter(function (t) { return t.out == null; }), rows = [];
      alive.forEach(function (T) {
        var team = T.isHuman ? T.picks[wk2] : (T.picks[wk2] = botPick(T, wk2));
        var g = team && gm[wk2][team], res = !team ? 'N' : g.pf > g.pa ? 'W' : g.pf === g.pa ? 'T' : 'L';
        rows.push({ T: T, team: team, res: res });
      });
      var survivors = rows.filter(function (r) { return r.res === 'W'; });
      var co = survivors.length === 0 && rows.length > 0;     // everyone would be out: they all advance and share the win
      rows.forEach(function (r) {
        if (r.team) r.T.used.push(r.team);
        if (r.res !== 'W' && !co) { r.T.out = wk2; r.T.reason = r.res === 'N' ? 'No pick' : r.res === 'T' ? 'Tied (' + r.team + ')' : r.team + ' lost'; }
      });
      S.results.push({ w: wk2, rows: rows.map(function (r) { return { idx: r.T.idx, team: r.team, res: r.res }; }), co: co,
        out: rows.filter(function (r) { return r.T.out === wk2; }).map(function (r) { return r.T.idx; }) });
      var left = S.teams.filter(function (t) { return t.out == null; });
      if (co || left.length <= 1 || wk2 === W - 1) { S.over = true; S.winners = left.map(function (t) { return t.idx; }); wk2++; break; }
    }
    S.week = Math.min(wk2, W - 1);
    S.phase = S.over ? 'done' : S.waiting ? 'waiting' : (live && openW < W && now >= (meta.lock[openW] || Infinity) ? 'pending' : 'open');
    S.openWeek = S.week;
    // pick history for future-week display: used teams so far include current-week pick only after it resolves
    return S;
  }

  // Real money pool: 80% of entry fees from real managers. Survivors (real) split it; if no real manager survived
  // to the end, the real managers who lasted longest split it. AI teams never receive money.
  function payouts(L, S) {
    if (!L.cash || !L.cash.on) return null;
    var humans = S.teams.filter(function (t) { return t.isHuman; });
    var pool = Math.round(L.cash.fee * humans.length * 0.8 * 100) / 100;
    if (!humans.length) return { pool: pool, fee: L.cash.fee, rows: [] };
    var score = function (t) { return t.out == null ? 1e9 : t.out; };
    var top = Math.max.apply(null, humans.map(score)), win = humans.filter(function (t) { return score(t) === top; });
    var each = Math.floor(pool / win.length * 100) / 100;
    return { pool: pool, fee: L.cash.fee, final: S.over, rows: win.map(function (t) { return { idx: t.idx, name: t.name, amount: each }; }) };
  }

  var api = { derive: derive, payouts: payouts };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Survivor = api;
})(typeof window !== 'undefined' ? window : globalThis);
