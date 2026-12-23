/* Acers Draft - league state.
 *
 * Nobody stores "the league state". Each manager stores only their OWN list of actions (buy / sell / lineup / draft pick),
 * each stamped with a time. Everyone's page replays all managers' actions in time order through the same deterministic
 * rules below and reaches the same league: who owns which player, coins, scores, standings. That is what makes
 * "a player can only be on one team" work without a server: if two managers grab the same star, the earlier timestamp
 * wins and the other action is rejected, identically on every device.
 *
 * Game modes (league.game):
 *   acers       start broke, earn coins from points, buy upgrades; head-to-head weeks
 *   traditional snake draft before week 1, free add/drop afterwards; head-to-head weeks
 *   survival    acers economy, but no matchups: the lowest score each week is eliminated, last team standing wins
 *
 * Phase w (a week index, 0-based) = the shopping window before week w's first kickoff. When it locks, bots act, lineups
 * freeze, and once the week's real stats are in, scores (and coins) are settled.
 */
(function (root) {
  var BOT_NAMES = ['Gridiron Ghosts', 'Blitz Brigade', 'Hail Mary Heroes', 'Pocket Presence', 'Red Zone Raiders',
    'Fourth & Long', 'Backfield Bandits', 'Checkdown Kings', 'Audible Army', 'Sack Exchange', 'Hurry Up Offense', 'Dime Package',
    'Trench Warfare', 'Two-Minute Drill', 'Goal Line Stand', 'Play Action', 'Pick Six Club', 'Screen Pass', 'Nickel Package', 'End Zone Dance',
    'Fumble Recovery', 'Onside Kicks', 'Pigskin Pirates', 'Turf Titans', 'Sideline Sages', 'Option Route', 'Snap Count', 'Third Down Kings',
    'Safety Blitz', 'Bootleg Boys', 'Flea Flicker', 'Hash Marks'];
  var STRATS = ['value', 'star', 'mixed', 'saver', 'value', 'star', 'mixed', 'value', 'saver', 'mixed', 'value', 'star'];
  var STYLE = { value: 'Value hunter', star: 'Star chaser', mixed: 'Gambler', saver: 'Penny pincher', you: 'Manager' };

  function mkRng(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function hash(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36) + str.length.toString(36);
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function roundRobin(n) {              // odd n gets a phantom team (index n): whoever draws it has a bye
    var m = n % 2 ? n + 1 : n, arr = []; for (var i = 0; i < m; i++) arr.push(i);
    var rounds = [];
    for (var r = 0; r < m - 1; r++) {
      var pairs = [];
      for (var j = 0; j < m / 2; j++) pairs.push([arr[j], arr[m - 1 - j]]);
      rounds.push(pairs);
      arr.splice(1, 0, arr.pop());
    }
    return rounds;
  }

  // ---------------------------------------------------------------- derive
  // inp: { eng, meta, league, teams:[{uid,name,joinedAt,acts}], now }   cache: object kept by caller per league
  function derive(inp, cache) {
    var eng = inp.eng, C = eng.C, P = eng.P, meta = inp.meta, L = inp.league, now = inp.now;
    var game = L.game || 'acers', live = L.clock === 'live', botsOn = L.bots !== false;
    var coinsOn = game !== 'traditional', size = L.size || C.size, start = L.startWeek | 0, W = C.weeks;
    var adv = L.adv || [], SL = eng.SLOTS, R = C.rosterMax;
    cache = cache || {}; cache.keys = cache.keys || []; cache.states = cache.states || [];

    var humans = inp.teams.slice().sort(function (a, b) {
      return (a.joinedAt - b.joinedAt) || (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0);
    }).slice(0, size);
    var N = botsOn ? size : humans.length;
    function priceOf(p, w) { return coinsOn ? eng.price(p, w) : 0; }
    function sellOf(p, w) { return coinsOn ? eng.sellPrice(p, w) : 0; }

    var rngNames = mkRng(L.seed | 0), names = BOT_NAMES.slice();
    for (var i = names.length - 1; i > 0; i--) { var j = Math.floor(rngNames() * (i + 1)); var t = names[i]; names[i] = names[j]; names[j] = t; }

    function lockOf(w) { return live ? meta.lock[w] : (adv[w - start] == null ? Infinity : adv[w - start]); }
    function openOf(w) {
      if (w === start) return -Infinity;
      return live ? (meta.readyAt[w - 1] == null ? Infinity : meta.readyAt[w - 1]) : adv[w - start - 1];
    }
    function closed(w) { return live ? now >= meta.lock[w] : adv[w - start] != null; }
    function scorable(w) { return w < eng.lastWeek; }

    function newTeam(idx, uid, name, isHuman, strat) {
      return { idx: idx, uid: uid, name: name, isHuman: isHuman, strategy: strat, auto: true, coins: coinsOn ? C.startCoins : 0,
        roster: [], lineup: [], w: 0, l: 0, t: 0, pf: 0, pa: 0, earned: 0, spent: 0, hist: [], out: null };
    }
    var base = { teams: [], owner: {}, results: [], fails: [], draft: null };
    humans.forEach(function (h, k) { base.teams.push(newTeam(k, h.uid, h.name || 'Team ' + (k + 1), true, 'you')); });
    for (var b = 0; humans.length + b < N; b++) base.teams.push(newTeam(humans.length + b, 'bot' + b, names[b % names.length], false, STRATS[b % STRATS.length]));
    var rounds = roundRobin(Math.max(N, 2));

    function finish(S, w, phase) {
      S.game = game; S.N = N; S.week = w; S.phase = phase; S.start = start; S.rounds = rounds; S.humans = humans.length;
      S.lockAt = lockOf(w); S.openAt = openOf(w); S.coinsOn = coinsOn;
      return S;
    }
    if (N < 2) { var S0 = clone(base); S0.waiting = true; return finish(S0, start, 'open'); }

    // all human actions, in the one global order every device agrees on
    var items = [], pickItems = [];
    humans.forEach(function (h, k) {
      (h.acts || []).forEach(function (a) {
        var it = { ts: a.ts, uid: h.uid, n: a.n | 0, idx: k, a: a };
        (a.t === 'pick' ? pickItems : items).push(it);
      });
    });
    function byOrder(a, b) { return (a.ts - b.ts) || (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0) || (a.n - b.n); }
    items.sort(byOrder); pickItems.sort(byOrder);

    var core = hash(JSON.stringify([L.seed, N, size, start, L.clock, game, botsOn, adv, L.draftAt, L.pickSecs, SL, R,
      humans.map(function (h) { return [h.uid, h.name, h.joinedAt]; }), eng.lastWeek, live ? [meta.lock, meta.readyAt] : 0,
      C.startCoins, C.priceK, C.priceExp, pickItems.map(function (m) { return [m.uid, m.ts, m.a.id]; })]));
    var S = clone(base), prevKey = core, phase = 'open', w, ptr = 0;

    // ------------------------------------------------ traditional: snake draft with a pick clock
    var drawnOpen = -Infinity;
    // Acers Draft: the host opens the market when everyone is in. Until then managers can only plan on their private board.
    var acersGate = game === 'acers' && !adv.length ? (L.draftAt != null ? L.draftAt : Infinity) : null;
    if (game === 'traditional') {
      var dr = runDraft(S);
      S.draft = dr;
      if (!dr.done && !(live && now >= meta.lock[start])) { return finish(S, start, 'draft'); }
      drawnOpen = dr.endTs;
    }

    for (w = start; w < W; w++) {
      var pStart = w === start ? -Infinity : lockOf(w - 1), pLock = lockOf(w), pOpen = w === start ? (acersGate != null ? acersGate : drawnOpen) : openOf(w);
      var mine = [];
      while (ptr < items.length && items[ptr].ts < pLock) { if (items[ptr].ts >= pStart) mine.push(items[ptr]); ptr++; }
      var isClosed = closed(w), canScore = isClosed && scorable(w);
      var key = hash(prevKey + '|' + w + '|' + isClosed + '|' + canScore + '|' + pOpen + '|' + JSON.stringify(mine.map(function (m) { return [m.uid, m.ts, m.a]; })));
      if (canScore && cache.keys[w] === key && cache.states[w]) { S = clone(cache.states[w]); prevKey = key; if (S.over) { phase = 'done'; break; } continue; }
      prevKey = key;

      mine.forEach(function (m) {
        var reason = m.ts < pOpen ? (game === 'traditional' && w === start ? 'Draft in progress' : (acersGate != null && w === start ? 'The host has not opened the market yet' : 'Market closed')) : applyAct(S, w, m);
        if (reason) S.fails.push({ idx: m.idx, uid: m.uid, w: w, ts: m.ts, t: m.a.t, id: m.a.id, reason: reason });
      });
      if (!isClosed) { phase = 'open'; break; }

      // lock: bots shop (after humans, so humans win contested players), lineups freeze
      S.teams.forEach(function (tm) {
        if (tm.isHuman || tm.out != null) return;
        botShop(S, tm, w, mkRng((L.seed | 0) ^ Math.imul(w + 1, 7919) ^ Math.imul(tm.idx + 1, 104729)));
      });
      S.teams.forEach(function (tm) { if (tm.out == null) refit(tm, w); });
      if (!canScore) { phase = 'pending'; break; }
      if (game === 'survival') scoreSurvival(S, w); else score(S, w);
      if (game === 'survival' && S.teams.filter(function (t) { return t.out == null; }).length <= 1) {
        S.over = true; cache.keys[w] = key; cache.states[w] = clone(S); phase = 'done'; break;
      }
      cache.keys[w] = key; cache.states[w] = clone(S);
      if (w === W - 1) phase = 'done';
    }
    if (w >= W) { phase = 'done'; w = W - 1; }
    var resF = finish(S, w, phase); resF.lobby = acersGate === Infinity && phase === 'open'; return resF;

    // ---- rules
    function refit(tm, wk) {
      tm.lineup = tm.auto ? eng.bestLineup(tm.roster, wk) : eng.fixLineup(tm.lineup, tm.roster, wk);
    }
    function applyAct(S, wk, m) {
      var tm = S.teams[m.idx], a = m.a, id = a.id;
      if (tm.out != null) return 'You have been eliminated';
      if (a.t === 'buy') {
        if (id == null || !P[id]) return 'Unknown player';
        var o = S.owner[id];
        if (o != null) return o === m.idx ? 'Already on your roster' : 'Taken by ' + S.teams[o].name;
        if (tm.roster.length >= R) return 'Roster full';
        var c = priceOf(P[id], wk);
        if (tm.coins < c) return 'Not enough coins';
        tm.coins -= c; tm.spent += c; tm.roster.push(id); S.owner[id] = m.idx; refit(tm, wk); return null;
      }
      if (a.t === 'sell') {
        if (S.owner[id] !== m.idx) return 'Not on your roster';
        tm.coins += sellOf(P[id], wk); tm.roster.splice(tm.roster.indexOf(id), 1); delete S.owner[id]; refit(tm, wk); return null;
      }
      if (a.t === 'lineup') { tm.auto = false; tm.lineup = (a.lineup || []).slice(0, SL.length); refit(tm, wk); return null; }
      if (a.t === 'auto') { tm.auto = true; refit(tm, wk); return null; }
      return 'Unknown action';
    }
    function credit(me, pts, bonus) {
      var earn = coinsOn ? Math.round(pts * C.ptsRate) + bonus : 0;
      me.coins += earn; me.earned += earn; return earn;
    }
    function score(S, wk) {
      var pairs = rounds[(wk - start) % rounds.length], games = [];
      pairs.forEach(function (pr) {
        var ia = pr[0], ib = pr[1];
        if (ia >= N || ib >= N) {          // bye week
          var T = S.teams[ia >= N ? ib : ia], pts = eng.scoreLineup(T.lineup, wk);
          T.pf += pts; var e = credit(T, pts, C.tieBonus);
          T.hist.push({ w: wk, pts: pts, opp: null, oppPts: 0, res: 'B', earn: e, lineup: T.lineup.slice() });
          return;
        }
        var A = S.teams[ia], B = S.teams[ib];
        var sa = eng.scoreLineup(A.lineup, wk), sb = eng.scoreLineup(B.lineup, wk);
        games.push({ a: A.idx, b: B.idx, sa: sa, sb: sb, la: A.lineup.slice(), lb: B.lineup.slice() });
        [[A, B, sa, sb], [B, A, sb, sa]].forEach(function (x) {
          var me = x[0], pts = x[2], opp = x[3];
          me.pf += pts; me.pa += opp;
          var res = pts > opp ? 'W' : pts < opp ? 'L' : 'T';
          if (res === 'W') me.w++; else if (res === 'L') me.l++; else me.t++;
          var earn = credit(me, pts, res === 'W' ? C.winBonus : res === 'L' ? C.lossBonus : C.tieBonus);
          me.hist.push({ w: wk, pts: pts, opp: x[1].idx, oppPts: opp, res: res, earn: earn, lineup: me.lineup.slice() });
        });
      });
      S.results.push({ w: wk, games: games });
    }
    function scoreSurvival(S, wk) {
      var alive = S.teams.filter(function (t) { return t.out == null; }), rows = [];
      alive.forEach(function (T) { rows.push({ t: T, pts: eng.scoreLineup(T.lineup, wk), lu: T.lineup.slice() }); });
      var loser = rows.slice().sort(function (a, b) { return (a.pts - b.pts) || (a.t.pf - b.t.pf) || (b.t.idx - a.t.idx); })[0];
      rows.forEach(function (r) {
        var T = r.t, dead = rows.length > 1 && T === loser.t;
        T.pf += r.pts;
        var earn = credit(T, r.pts, dead ? C.lossBonus : C.winBonus);
        if (dead) T.l++; else T.w++;
        T.hist.push({ w: wk, pts: r.pts, opp: null, oppPts: 0, res: dead ? 'X' : 'S', earn: earn, lineup: r.lu });
      });
      if (rows.length > 1) {
        var T2 = loser.t; T2.out = wk;
        T2.roster.forEach(function (id) { delete S.owner[id]; }); T2.roster = []; T2.lineup = [];
      }
      S.results.push({ w: wk, survival: rows.map(function (r) { return { idx: r.t.idx, pts: r.pts }; }), eliminated: rows.length > 1 ? loser.t.idx : null });
    }
    function botShop(S, tm, wk, rng) {
      var s = tm.strategy, guard = 0, maxActs = (wk === start && game !== 'traditional') ? 12 : (game === 'traditional' ? 2 : 3);
      if (coinsOn && s === 'saver' && wk > start && (wk - start) % 3 !== 0) return;
      var minGain = coinsOn ? 0.4 : 1.2;
      while (guard++ < maxActs) {
        var baseV = eng.lineupValue(tm.roster, wk), best = null, bestScore = 0;
        var sorted = tm.roster.slice().sort(function (a, b) { return eng.form(P[a], wk) - eng.form(P[b], wk) || a - b; });
        var drops = [null].concat(sorted.slice(0, 4));
        var cands = eng.candidates(wk).filter(function (cid) {
          return S.owner[cid] == null && priceOf(P[cid], wk) <= tm.coins + 80;
        }).slice(0, 80);
        for (var ci = 0; ci < cands.length; ci++) {
          var cid = cands[ci], cp = priceOf(P[cid], wk);
          for (var di = 0; di < drops.length; di++) {
            var d = drops[di];
            if (d == null && tm.roster.length >= R) continue;
            if (d != null && tm.roster.length < R && wk === start && game !== 'traditional') continue;
            var net = cp - (d == null ? 0 : sellOf(P[d], wk));
            if (net > tm.coins) continue;
            var next = tm.roster.filter(function (x) { return x !== d; }).concat([cid]);
            var gain = eng.lineupValue(next, wk) - baseV;
            if (gain < minGain) continue;
            var sc;
            if (!coinsOn) sc = gain * (0.9 + rng() * 0.2);
            else if (s === 'star') sc = gain * (0.88 + rng() * 0.24);
            else if (s === 'saver') sc = tm.coins >= 35 ? gain : 0;
            else if (s === 'mixed') sc = gain / Math.max(3, net) * (0.6 + rng() * 0.8);
            else sc = gain / Math.max(3, net) * (0.85 + rng() * 0.3);
            if (sc > bestScore) { bestScore = sc; best = { cid: cid, d: d }; }
          }
        }
        if (!best) break;
        if (best.d != null) {
          tm.coins += sellOf(P[best.d], wk); tm.roster.splice(tm.roster.indexOf(best.d), 1); delete S.owner[best.d];
        }
        var pr = priceOf(P[best.cid], wk);
        tm.coins -= pr; tm.spent += pr; tm.roster.push(best.cid); S.owner[best.cid] = tm.idx;
      }
    }

    // ---- snake draft
    function runDraft(S) {
      var T = ((L.pickSecs | 0) || 60) * 1000, DR = SL.length, total = N * DR;   // the draft fills the starting lineup only; the bench is filled afterwards from free agents
      var rng = mkRng((L.seed | 0) ^ 0x5eed), order = [], perm = [];
      for (var q = 0; q < N; q++) perm.push(q);
      for (var q2 = N - 1; q2 > 0; q2--) { var r2 = Math.floor(rng() * (q2 + 1)); var tmp = perm[q2]; perm[q2] = perm[r2]; perm[r2] = tmp; }
      for (var rd = 0; rd < DR; rd++) (rd % 2 ? perm.slice().reverse() : perm).forEach(function (x) { order.push(x); });
      var dr = { order: order, picks: [], done: false, started: false, onClock: null, clockStart: null, clockEnd: null, total: total, secs: T / 1000, endTs: Infinity, startTs: null };
      var closedNow = live && now >= meta.lock[start];
      var startT = L.draftAt != null ? L.draftAt : (closedNow ? meta.lock[start] : null);
      if (startT == null) return dr;
      dr.started = true; dr.startTs = startT;
      var pool = P.map(function (p) { return p.id; }).sort(function (a, b) {
        return (eng.form(P[b], start) - eng.REPL[P[b].p]) - (eng.form(P[a], start) - eng.REPL[P[a].p]) || a - b;
      });
      var used = {};
      var t = startT, k;
      for (k = 0; k < total; k++) {
        var idx = order[k], tm = S.teams[idx], pickAt, id = null, found = null, isHuman = tm.isHuman;
        if (isHuman) {
          for (var q3 = 0; q3 < pickItems.length; q3++) {
            var m = pickItems[q3];
            if (m.idx === idx && !m.used && m.ts >= t && m.ts < t + T && P[m.a.id] && S.owner[m.a.id] == null) { found = m; break; }
          }
        }
        if (found) { pickAt = found.ts; id = found.a.id; found.used = true; }
        else if (isHuman && !closedNow) { pickAt = t + T; }
        else pickAt = t;
        if (!found && isHuman && pickAt > now && !closedNow) {
          dr.onClock = idx; dr.clockStart = t; dr.clockEnd = pickAt; break;
        }
        if (!found && !isHuman && pickAt > now && !closedNow) { dr.onClock = idx; dr.clockStart = t; dr.clockEnd = t; break; }
        if (id == null && isHuman) {                  // a human who ran out the clock forfeits the pick; play moves on
          dr.picks.push({ k: k, idx: idx, id: null, ts: pickAt, forfeit: true });
          t = pickAt; continue;
        }
        if (id == null) id = autoPick(S, tm, k, pool, rng);
        if (id == null) break;
        tm.roster.push(id); S.owner[id] = idx; used[id] = 1;
        if (isHuman) refit(tm, start);        // show the pick in the lineup right away
        dr.picks.push({ k: k, idx: idx, id: id, ts: pickAt, auto: !found });
        t = pickAt;
      }
      if (dr.picks.length >= total) {
        dr.done = true; dr.endTs = t;
        S.teams.forEach(function (tm2) { refit(tm2, start); });
      }
      pickItems.forEach(function (m) {   // picks that were never used
        if (!m.used && m.ts < (dr.done ? dr.endTs : now) + 1) S.fails.push({ idx: m.idx, uid: m.uid, w: start, ts: m.ts, t: 'pick', id: m.a.id, reason: 'Not your turn, or already drafted' });
      });
      return dr;
    }
    function autoPick(S, tm, k, pool, rng) {
      var have = {}, need = {}, flex = 0;
      tm.roster.forEach(function (id) { var p = P[id].p; have[p] = (have[p] || 0) + 1; });
      SL.forEach(function (s) { if (s === 'FLEX') flex++; else need[s] = (need[s] || 0) + 1; });
      var rem = SL.length - tm.roster.length, mustSpecial = 0;
      ['K', 'DEF'].forEach(function (p) { mustSpecial += Math.max(0, (need[p] || 0) - (have[p] || 0)); });
      var forceSpecial = rem <= mustSpecial;
      var cands = [];
      for (var i = 0; i < pool.length && cands.length < 3; i++) {
        var id = pool[i], p = P[id];
        if (S.owner[id] != null) continue;
        var pos = p.p, special = pos === 'K' || pos === 'DEF';
        if (forceSpecial ? !(special && (have[pos] || 0) < (need[pos] || 0)) : special) continue;
        var cap = (need[pos] || 0) + (special ? 0 : (pos === 'QB' ? 1 : flex + 1));
        if (!special && (have[pos] || 0) >= cap) continue;
        cands.push(id);
      }
      if (!cands.length) { for (var j = 0; j < pool.length; j++) if (S.owner[pool[j]] == null) return pool[j]; return null; }
      return cands[Math.floor(rng() * cands.length)];
    }
  }

  function standings(S) {
    if (S.game === 'survival') {
      return S.teams.slice().sort(function (a, b) {
        var ao = a.out == null ? 1e9 : a.out, bo = b.out == null ? 1e9 : b.out;
        return (bo - ao) || (b.pf - a.pf) || (a.idx - b.idx);
      });
    }
    return S.teams.slice().sort(function (a, b) {
      return (b.w + b.t * 0.5) - (a.w + a.t * 0.5) || b.pf - a.pf || a.idx - b.idx;
    });
  }

  // Cash terms. Prize pool = 80% of (entry fees from real managers + in-game purchases); AI teams pay nothing and win nothing.
  var PAY_SPLIT = [0.5, 0.3, 0.2];
  function payouts(L, S) {
    if (!L.cash || !L.cash.on) return null;
    var fee = +L.cash.fee || 0, humans = S.teams.filter(function (t) { return t.isHuman; });
    var pool = Math.round(fee * humans.length * 0.8 * 100) / 100;
    var real = standings(S).filter(function (t) { return t.isHuman; }).slice(0, PAY_SPLIT.length);
    var wsum = PAY_SPLIT.slice(0, real.length).reduce(function (a, b) { return a + b; }, 0) || 1;
    return { pool: pool, fee: fee, rows: real.map(function (t, i) { return { idx: t.idx, name: t.name, amount: Math.round(pool * PAY_SPLIT[i] / wsum * 100) / 100 }; }) };
  }

  var api = { derive: derive, standings: standings, payouts: payouts, STYLE: STYLE, BOT_NAMES: BOT_NAMES, mkRng: mkRng, hash: hash, PAY_SPLIT: PAY_SPLIT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.League = api;
})(typeof self !== 'undefined' ? self : this);
