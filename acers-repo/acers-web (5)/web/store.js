/* Rags to Riches FF - storage. Two interchangeable backends with the same small API:
 *   RemoteStore: the artifact's shared database (leagues are visible to everyone who can open this page)
 *   LocalStore : this browser only (fallback when the shared database is unavailable; also used for testing)
 * Data layout:  leagues/{lid}            league settings (written by its creator)
 *               leagues/{lid}/teams/{uid} one manager's team: name, joinedAt and THEIR OWN action list (single writer)
 *               data/users/{uid}/mine     private list of league ids I belong to
 */
(function (root) {
  root.__recovery = /type=recovery/.test(String(root.location && root.location.hash));
  function rid(n) { var s = '', c = 'abcdefghjkmnpqrstuvwxyz23456789'; for (var i = 0; i < n; i++) s += c[Math.floor(Math.random() * c.length)]; return s; }

  // ------------------------------------------------------------------ local
  // Private draft board (a manager's own ranked wish list). Never written to the shared team document, so nobody else can read it.
  function lsGet(uid, lid) { try { var v = JSON.parse(root.localStorage.getItem('acers.board.' + uid + '.' + lid) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  function lsPut(uid, lid, ids) { try { root.localStorage.setItem('acers.board.' + uid + '.' + lid, JSON.stringify(ids)); } catch (e) {} }
  function LocalStore(uid) {
    var KEY = 'r2r.local.db.v2', self = this, listeners = [];
    this.kind = 'local'; this.uid = uid;
    function load() { try { return JSON.parse(localStorage.getItem(KEY)) || { leagues: {}, teams: {}, mine: {} }; } catch (e) { return { leagues: {}, teams: {}, mine: {} }; } }
    function save(db) { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { /* full or blocked */ } }
    function emit() { listeners.slice().forEach(function (f) { f(); }); }
    window.addEventListener('storage', function (e) { if (e.key === KEY) emit(); });
    function snap(lid) {
      var db = load(), l = db.leagues[lid]; if (!l) return null;
      return { league: Object.assign({ id: lid }, l), teams: Object.keys(db.teams[lid] || {}).map(function (u) { return db.teams[lid][u]; }) };
    }
    this.getMine = function () { return Promise.resolve(load().mine[uid] || []); };
    this.addMine = function (lid) {
      var db = load(); db.mine[uid] = (db.mine[uid] || []).filter(function (x) { return x !== lid; }).concat([lid]); save(db); return Promise.resolve();
    };
    this.createLeague = function (doc) {
      var db = load(), lid = rid(8); db.leagues[lid] = doc; db.teams[lid] = {}; save(db); emit(); return Promise.resolve(lid);
    };
    this.findByCode = function (code) {
      var db = load(), id = Object.keys(db.leagues).filter(function (k) { return db.leagues[k].code === code; })[0];
      return Promise.resolve(id ? snap(id) : null);
    };
    this.listPublic = function () {
      var db = load();
      return Promise.resolve(Object.keys(db.leagues).filter(function (k) { return db.leagues[k].public; }).map(snap));
    };
    this.watch = function (lid, cb) {
      var f = function () { var s = snap(lid); if (s) cb(s); };
      listeners.push(f); setTimeout(f, 0);
      return function () { listeners = listeners.filter(function (x) { return x !== f; }); };
    };
    this.getBoard = function (lid) { return Promise.resolve(lsGet(uid, lid)); };
    this.putBoard = function (lid, ids) { lsPut(uid, lid, ids); return Promise.resolve(); };
    this.putTeam = function (lid, team) {
      var db = load(); (db.teams[lid] = db.teams[lid] || {})[team.uid] = team; save(db); emit(); return Promise.resolve();
    };
    this.patchLeague = function (lid, patch) {
      var db = load(); Object.assign(db.leagues[lid], patch); save(db); emit(); return Promise.resolve();
    };
  }

  // ----------------------------------------------------------------- remote
  function RemoteStore(db, uid) {
    this.kind = 'remote'; this.uid = uid;
    var chains = {};
    function queue(key, fn) {            // one write at a time per document
      var p = (chains[key] || Promise.resolve()).then(fn, fn);
      chains[key] = p.catch(function () { });
      return p;
    }
    function lg(d) { return Object.assign({ id: d.id }, d.data()); }
    this.getMine = function () {
      return db.doc('data/users/' + uid + '/mine').get().then(function (s) { return s.exists ? (s.data().ids || []) : []; });
    };
    this.addMine = function (lid) {
      var ref = db.doc('data/users/' + uid + '/mine');
      return queue('mine', function () {
        return ref.get().then(function (s) {
          var ids = s.exists ? (s.data().ids || []) : [];
          if (ids.indexOf(lid) < 0) ids = ids.concat([lid]);
          return ref.set({ ids: ids });
        });
      });
    };
    this.createLeague = function (doc) {
      var lid = rid(8);
      return db.doc('leagues/' + lid).set(doc).then(function () { return lid; });
    };
    function withTeams(l) {
      return db.collection('leagues/' + l.id + '/teams').get().then(function (ts) {
        return { league: l, teams: ts.docs.map(function (d) { return d.data(); }) };
      });
    }
    this.findByCode = function (code) {
      return db.collection('leagues').where('code', '==', code).limit(1).get().then(function (q) {
        return q.empty ? null : withTeams(lg(q.docs[0]));
      });
    };
    this.listPublic = function () {
      return db.collection('leagues').where('public', '==', true).orderBy('createdAt', 'desc').limit(25).get().then(function (q) {
        return Promise.all(q.docs.map(function (d) { return withTeams(lg(d)); }));
      });
    };
    this.watch = function (lid, cb) {
      var league = null, teams = [], dead = false;
      function fire() { if (!dead && league) cb({ league: league, teams: teams }); }
      var u1 = db.doc('leagues/' + lid).onSnapshot(function (s) { if (s.exists) { league = lg(s); fire(); } }, function () { });
      var u2 = db.collection('leagues/' + lid + '/teams').onSnapshot(function (q) { teams = q.docs.map(function (d) { return d.data(); }); fire(); }, function () { });
      return function () { dead = true; u1(); u2(); };
    };
    this.getBoard = function (lid) { return Promise.resolve(lsGet(uid, lid)); };
    this.putBoard = function (lid, ids) { lsPut(uid, lid, ids); return Promise.resolve(); };
    this.putTeam = function (lid, team) {
      return queue('t:' + lid, function () { return db.doc('leagues/' + lid + '/teams/' + team.uid).set(team); });
    };
    this.patchLeague = function (lid, patch) {
      return queue('l:' + lid, function () { return db.doc('leagues/' + lid).update(patch); });
    };
  }

  // ---------------------------------------------------------------- Supabase (hosted version)
  function SupabaseStore(sb, uid, user) {
    this.kind = 'remote'; this.uid = uid; this.user = user || null; var self = this;
    function res(r) { if (r.error) throw r.error; return r.data; }
    this.skew = 0;     // server time minus this device's clock (ms); keeps move timestamps honest even if a phone clock is off
    this.syncClock = function () {
      var t0 = Date.now();
      return sb.rpc('server_now').then(function (r) {
        var t1 = Date.now();
        if (!r.error && r.data != null) self.skew = Number(r.data) - (t0 + t1) / 2;
      }).catch(function () {});
    };
    this.account = {
      email: function () { return self.user && self.user.email || ''; },
      isGuest: function () { return !self.user || !!self.user.is_anonymous || !self.user.email; },
      save: function (email, pw) {
        return sb.auth.updateUser({ email: email, password: pw }, { emailRedirectTo: location.origin }).then(res).then(function (d) { self.user = d.user; return d.user; });
      },
      signIn: function (email, pw) { return sb.auth.signInWithPassword({ email: email, password: pw }).then(res); },
      signOut: function () { return sb.auth.signOut(); },
      reset: function (email) { return sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin }).then(res); },
      setPassword: function (pw) { return sb.auth.updateUser({ password: pw }).then(res); }
    };
    function lg(r) { return Object.assign({}, r.doc, { id: r.id, code: r.code, public: r.is_public }); }
    function snap(l, ts) { return { league: lg(l), teams: ts.map(function (t) { return t.doc; }) }; }
    this.getMine = function () {
      return sb.from('teams').select('league_id').eq('uid', uid).then(function (r) { return (r.data || []).map(function (x) { return x.league_id; }); });
    };
    this.addMine = function () { return Promise.resolve(); };            // membership = having a team row
    this.createLeague = function (doc) {
      return sb.from('leagues').insert({ code: doc.code, is_public: !!doc.public, doc: doc }).select('id').single()
        .then(function (r) { if (r.error) throw r.error; return r.data.id; });
    };
    this.findByCode = function (code) {
      return sb.rpc('find_league', { p_code: code }).then(function (r) {
        var l = (r.data || [])[0]; if (!l) return null;
        return sb.rpc('league_teams', { p_id: l.id }).then(function (t) { return snap(l, t.data || []); });
      });
    };
    this.listPublic = function () {
      return sb.from('leagues').select('*').eq('is_public', true).order('created_at', { ascending: false }).limit(25).then(function (r) {
        return Promise.all((r.data || []).map(function (l) { return sb.rpc('league_teams', { p_id: l.id }).then(function (t) { return snap(l, t.data || []); }); }));
      });
    };
    this.watch = function (lid, cb) {
      var dead = false;
      function pull() {
        Promise.all([sb.from('leagues').select('*').eq('id', lid).single(), sb.rpc('league_teams', { p_id: lid })]).then(function (x) {
          if (!dead && x[0].data) cb(snap(x[0].data, x[1].data || []));
        });
      }
      pull();
      var ch = sb.channel('lg-' + lid)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'teams', filter: 'league_id=eq.' + lid }, pull)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'leagues', filter: 'id=eq.' + lid }, pull).subscribe();
      var poll = setInterval(pull, 20000);                                  // safety net if realtime drops
      return function () { dead = true; clearInterval(poll); sb.removeChannel(ch); };
    };
    this.getBoard = function (lid) {
      return sb.from('draft_boards').select('ids').eq('league_id', lid).eq('uid', uid).maybeSingle().then(function (r) {
        if (r.error) return lsGet(uid, lid);
        var ids = r.data && Array.isArray(r.data.ids) ? r.data.ids : null;
        if (ids) { lsPut(uid, lid, ids); return ids; }
        return lsGet(uid, lid);
      }).catch(function () { return lsGet(uid, lid); });
    };
    this.putBoard = function (lid, ids) {
      lsPut(uid, lid, ids);                                   // always keep a copy on this device
      return sb.from('draft_boards').upsert({ league_id: lid, uid: uid, ids: ids, updated_at: new Date().toISOString() }).then(function () {}).catch(function () {});
    };
    this.putTeam = function (lid, team) {
      return sb.from('teams').upsert({ league_id: lid, uid: uid, doc: team }).then(function (r) { if (r.error) throw r.error; });
    };
    this.patchLeague = function (lid, patch) {
      return sb.from('leagues').select('doc').eq('id', lid).single().then(function (r) {
        return sb.from('leagues').update({ doc: Object.assign({}, r.data.doc, patch) }).eq('id', lid);
      });
    };
  }
  

  // Resolve the best available backend. Never rejects.
  function open() {
    function withTimeout(p, ms) { return Promise.race([p, new Promise(function (r) { setTimeout(function () { r(null); }, ms); })]); }
    function localUid() {
      var q = /[?&]u=([\w-]+)/.exec(location.search); if (q) return 'u-' + q[1];
      try { var u = localStorage.getItem('r2r.uid'); if (!u) { u = 'u-' + rid(10); localStorage.setItem('r2r.uid', u); } return u; } catch (e) { return 'u-' + rid(10); }
    }
    if (root.SUPABASE_CONFIG && root.supabase && !/[?&]local=1/.test(location.search)) {
      var sb = root.supabase.createClient(root.SUPABASE_CONFIG.url, root.SUPABASE_CONFIG.key);
      return withTimeout(sb.auth.getSession().then(function (r) {
        if (r.data && r.data.session) return r.data.session.user;
        return sb.auth.signInAnonymously().then(function (x) { if (x.error) throw x.error; return x.data.user; });
      }), 8000).then(function (user) {
        if (!user) throw new Error('no session');
        var s = new SupabaseStore(sb, user.id, user); s.sb = sb; return s.syncClock().then(function () { return s; });
      }).catch(function (e) { var l = new LocalStore(localUid()); l.why = 'Could not reach the database: ' + ((e && e.message) || e); return l; });
    }
    if (root.SUPABASE_CONFIG && !root.supabase) { var l2 = new LocalStore(localUid()); l2.why = 'The database library did not load (blocked or offline).'; return Promise.resolve(l2); }
    if (!(root.claude && root.claude.use) || /[?&]local=1/.test(location.search)) return Promise.resolve(new LocalStore(localUid()));
    return withTimeout(Promise.all([root.claude.use('db'), root.claude.use('user')]), 6000).then(function (r) {
      if (!r || !r[0] || !r[1]) return null;
      return Promise.resolve(r[1].id()).then(function (uid) { return uid ? new RemoteStore(r[0], uid) : null; });
    }).catch(function () { return null; }).then(function (s) { return s || new LocalStore(localUid()); });
  }

  root.Store = { open: open, LocalStore: LocalStore, RemoteStore: RemoteStore, SupabaseStore: SupabaseStore, rid: rid };
})(typeof self !== 'undefined' ? self : this);
