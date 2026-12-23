/* Rags to Riches FF - game rules (pure logic, no DOM, no storage). Browser + node. */
(function (root) {
  var STANDARD = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'K', 'DEF'];
  var REPL = { QB: 12, RB: 6, WR: 6, TE: 4, K: 7, DEF: 6 };
  var DEFAULTS = {
    weeks: 18, size: 12, bench: 10,
    startCoins: 60, sellRate: 0.8,
    priorWeight: 4,                    // games of last-season form baked into a price at the start
    priceBase: 2, priceK: 1.7, priceExp: 1.5,
    ptsRate: 0.35, winBonus: 10, lossBonus: 4, tieBonus: 7
  };

  function create(players, meta, cfgOverride) {
    var C = {}, k;
    for (k in DEFAULTS) C[k] = DEFAULTS[k];
    for (k in (cfgOverride || {})) C[k] = cfgOverride[k];
    C.weeks = (meta && meta.weeks) || C.weeks;
    var SLOTS = (cfgOverride && cfgOverride.slots && cfgOverride.slots.length) ? cfgOverride.slots.slice() : STANDARD.slice();
    C.rosterMax = (cfgOverride && cfgOverride.rosterMax) || SLOTS.length + C.bench;
    var P = players, W = C.weeks, lastWeek = (meta && meta.lastWeek) || 0, byes = (meta && meta.byes) || {};

    var cumPts = [], cumGp = [];
    P.forEach(function (p) {
      var s = [0], g = [0];
      for (var w = 0; w < W; w++) {
        var v = p.g[w];
        s.push(s[w] + (v == null ? 0 : v)); g.push(g[w] + (v == null ? 0 : 1));
      }
      cumPts[p.id] = s; cumGp[p.id] = g;
    });
    var byeSet = {};
    Object.keys(byes).forEach(function (t) { byeSet[t] = {}; byes[t].forEach(function (w) { byeSet[t][w] = 1; }); });

    var priceCache = {}, formCache = {}, candCache = {};
    function isBye(p, w) { return !!(byeSet[p.t] && byeSet[p.t][w]); }
    function effPpg(p, w) { return (p.pr * C.priorWeight + cumPts[p.id][w]) / (C.priorWeight + cumGp[p.id][w]); }
    function recentAvg(p, w) {
      var n = 0, s = 0;
      for (var i = w - 1; i >= 0 && n < 3; i--) if (p.g[i] != null) { s += p.g[i]; n++; }
      return n ? s / n : null;
    }
    function form(p, w) {
      var key = w * 100000 + p.id;
      if (formCache[key] != null) return formCache[key];
      var e = effPpg(p, w), r = recentAvg(p, w);
      return (formCache[key] = r == null ? e : 0.5 * e + 0.5 * r);
    }
    function price(p, w) {
      var key = w * 100000 + p.id;
      if (priceCache[key] != null) return priceCache[key];
      var vor = Math.max(0, effPpg(p, w) - REPL[p.p]);
      return (priceCache[key] = Math.round(C.priceBase + C.priceK * Math.pow(vor, C.priceExp)));
    }
    function sellPrice(p, w) { return Math.floor(price(p, w) * C.sellRate); }
    function fits(slot, pos) { return slot === 'FLEX' ? (pos === 'RB' || pos === 'WR' || pos === 'TE') : slot === pos; }

    function bestLineup(rosterIds, w) {
      var avail = rosterIds.map(function (id) { return P[id]; })
        .filter(function (p) { return !isBye(p, w); })
        .sort(function (a, b) { return form(b, w) - form(a, w) || a.id - b.id; });
      var used = {};
      return SLOTS.map(function (slot) {
        for (var i = 0; i < avail.length; i++) {
          var p = avail[i];
          if (!used[p.id] && fits(slot, p.p)) { used[p.id] = 1; return p.id; }
        }
        return null;
      });
    }
    function lineupValue(rosterIds, w) {
      var l = bestLineup(rosterIds, w), s = 0;
      for (var i = 0; i < l.length; i++) if (l[i] != null) s += form(P[l[i]], w);
      return s;
    }
    // keep a hand-made lineup legal after roster changes: drop strangers, fill holes with the best fit
    function fixLineup(lineup, rosterIds, w) {
      var on = {}; rosterIds.forEach(function (id) { on[id] = 1; });
      var seen = {};
      var cur = SLOTS.map(function (slot, i) {
        var id = lineup[i];
        if (id == null || !on[id] || seen[id] || !fits(slot, P[id].p)) return null;
        seen[id] = 1; return id;
      });
      var rest = rosterIds.filter(function (id) { return !seen[id] && !isBye(P[id], w); })
        .sort(function (a, b) { return form(P[b], w) - form(P[a], w) || a - b; });
      for (var i = 0; i < cur.length; i++) {
        if (cur[i] != null) continue;
        for (var j = 0; j < rest.length; j++) {
          if (fits(SLOTS[i], P[rest[j]].p)) { cur[i] = rest[j]; rest.splice(j, 1); break; }
        }
      }
      return cur;
    }
    function scoreLineup(lineup, w) {
      var s = 0;
      lineup.forEach(function (id) { if (id != null) s += P[id].g[w] || 0; });
      return Math.round(s * 10) / 10;
    }
    // players worth a bot's attention in week w: best by form plus best form-per-coin
    function candidates(w) {
      if (candCache[w]) return candCache[w];
      var ids = P.map(function (p) { return p.id; });
      var byForm = ids.slice().sort(function (a, b) { return form(P[b], w) - form(P[a], w) || a - b; });
      var byValue = ids.slice().sort(function (a, b) {
        return (form(P[b], w) - REPL[P[b].p] + 2) / price(P[b], w) - (form(P[a], w) - REPL[P[a].p] + 2) / price(P[a], w) || a - b;
      });
      var seen = {}, out = [];
      for (var i = 0; i < 150; i++) [byForm[i], byValue[i]].forEach(function (id) { if (id != null && !seen[id]) { seen[id] = 1; out.push(id); } });
      return (candCache[w] = out);
    }

    return {
      C: C, P: P, meta: meta, SLOTS: SLOTS, REPL: REPL, lastWeek: lastWeek,
      price: price, sellPrice: sellPrice, form: form, effPpg: effPpg, recentAvg: recentAvg, isBye: isBye, fits: fits,
      bestLineup: bestLineup, lineupValue: lineupValue, fixLineup: fixLineup, scoreLineup: scoreLineup, candidates: candidates
    };
  }

  var api = { create: create, STANDARD: STANDARD, REPL: REPL, DEFAULTS: DEFAULTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.GameEngine = api;
})(typeof self !== 'undefined' ? self : this);
