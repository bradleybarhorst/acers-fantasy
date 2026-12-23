#!/usr/bin/env python3
"""Refresh the live NFL data for Rags to Riches FF.

Pulls free nflverse data (weekly player stats + schedule) and writes:
  players.json  - one player per line: id, name, pos, team, prior-season ppg, weekly PPR points
  meta.json     - season, last fully completed week, lock times, bye weeks, when each week's data became ready

Usage:  python3 refresh_data.py [season]        (default: current NFL season)
Re-run weekly (Tuesday/Wednesday), then republish the page.
"""
import io, json, os, sys, urllib.request, datetime as dt
from zoneinfo import ZoneInfo
import pandas as pd

BASE = 'https://github.com/nflverse/nflverse-data/releases/download'
POS = ['QB', 'RB', 'WR', 'TE', 'K']
REPL = {'QB': 12, 'RB': 6, 'WR': 6, 'TE': 4, 'K': 7, 'DEF': 6}
OUT = os.path.dirname(os.path.abspath(__file__))
ET = ZoneInfo('America/New_York')
TEAM = {'ARI':'Cardinals','ATL':'Falcons','BAL':'Ravens','BUF':'Bills','CAR':'Panthers','CHI':'Bears','CIN':'Bengals','CLE':'Browns','DAL':'Cowboys','DEN':'Broncos','DET':'Lions','GB':'Packers','HOU':'Texans','IND':'Colts','JAX':'Jaguars','KC':'Chiefs','LA':'Rams','LAC':'Chargers','LV':'Raiders','MIA':'Dolphins','MIN':'Vikings','NE':'Patriots','NO':'Saints','NYG':'Giants','NYJ':'Jets','PHI':'Eagles','PIT':'Steelers','SEA':'Seahawks','SF':'49ers','TB':'Buccaneers','TEN':'Titans','WAS':'Commanders'}

def get(url):
    with urllib.request.urlopen(url, timeout=120) as r:
        return pd.read_csv(io.BytesIO(r.read()), low_memory=False)

def stats(season):
    try:
        d = get(f'{BASE}/stats_player/stats_player_week_{season}.csv')
    except Exception:
        return None
    return d[(d.season_type == 'REG') & d.position.isin(POS)]

def team_stats(season):
    try:
        d = get(f'{BASE}/stats_team/stats_team_week_{season}.csv')
    except Exception:
        return None
    return d[d.season_type == 'REG']

def kicker_points(r):
    f = lambda c: float(r[c]) if c in r and pd.notna(r[c]) else 0.0
    return (3 * (f('fg_made_0_19') + f('fg_made_20_29') + f('fg_made_30_39')) + 4 * f('fg_made_40_49') + 5 * f('fg_made_50_59')
            + 6 * f('fg_made_60_') + f('pat_made') - f('fg_missed') - f('pat_missed'))

def pa_points(pa):
    return 10 if pa == 0 else 7 if pa <= 6 else 4 if pa <= 13 else 1 if pa <= 20 else 0 if pa <= 27 else -1 if pa <= 34 else -4

def def_points(r, pa):
    f = lambda c: float(r[c]) if c in r and pd.notna(r[c]) else 0.0
    return (f('def_sacks') + 2 * f('def_interceptions') + 2 * f('fumble_recovery_opp') + 6 * (f('def_tds') + f('special_teams_tds'))
            + 2 * f('def_safeties') + 2 * (f('def_fg_blocks') + f('def_punt_blocks') + f('def_pat_blocks')) + pa_points(pa))

now = dt.datetime.now(dt.timezone.utc)
season = int(sys.argv[1]) if len(sys.argv) > 1 else (now.year if now.month >= 3 else now.year - 1)
cur, old = stats(season), stats(season - 1)
allsched = get(f'{BASE}/schedules/games.csv')
sched = allsched[(allsched.season == season) & (allsched.game_type == 'REG')].copy()
sched['kick'] = [dt.datetime.strptime(f'{d} {t}', '%Y-%m-%d %H:%M').replace(tzinfo=ET).astimezone(dt.timezone.utc)
                 for d, t in zip(sched.gameday, sched.gametime.fillna('13:00'))]
WEEKS = int(sched.week.max())

lock, last_kick, complete, byes = [], [], [], {}
teams = sorted(set(sched.home_team) | set(sched.away_team))
for w in range(1, WEEKS + 1):
    g = sched[sched.week == w]
    lock.append(int(g.kick.min().timestamp() * 1000))
    last_kick.append(int(g.kick.max().timestamp() * 1000))
    complete.append(bool(g.result.notna().all()))
    for t in teams:
        if t not in set(g.home_team) | set(g.away_team):
            byes.setdefault(t, []).append(w - 1)
last_week = 0
while last_week < WEEKS and complete[last_week]:
    last_week += 1
if cur is None:
    last_week = 0

# when each completed week became playable (market opens). Keep earlier values across refreshes.
prev = {}
p = os.path.join(OUT, 'meta.json')
if os.path.exists(p):
    try: prev = json.load(open(p)).get('readyAt', [])
    except Exception: prev = []
ready = []
for w in range(WEEKS):
    if w >= last_week: ready.append(None)
    elif w < len(prev) and prev[w]: ready.append(prev[w])
    elif prev: ready.append(int(now.timestamp() * 1000))       # newly completed: opens now
    else: ready.append(last_kick[w] + 8 * 3600 * 1000)          # first build: ~8h after last game

def def_weeks(tstats, games, last):
    out = {}
    if tstats is None: return out
    pa = {}
    for _, g in games.iterrows():
        if pd.notna(g.home_score): pa[(g.home_team, int(g.week))] = float(g.away_score); pa[(g.away_team, int(g.week))] = float(g.home_score)
    for _, r in tstats.iterrows():
        w = int(r.week); t = r.team
        if w <= last and (t, w) in pa:
            out.setdefault(t, {})[w] = round(def_points(r, pa[(t, w)]), 1)
    return out
cur_t, old_t = team_stats(season), team_stats(season - 1)
old_games = allsched[(allsched.season == season - 1) & (allsched.game_type == 'REG')]
def_cur = def_weeks(cur_t, sched, last_week)
def_old = def_weeks(old_t, old_games, 99)

prior = {}
if old is not None:
    for pid, g in old.groupby('player_id'):
        pos = g.position.iloc[-1]
        pts = g.apply(kicker_points, axis=1).sum() if pos == 'K' else g.fantasy_points_ppr.sum()
        prior[pid] = (pts + 3 * REPL[pos]) / (len(g) + 3)
out = []
ids = set(cur.player_id) if cur is not None else set()
ids |= {pid for pid, g in (old.groupby('player_id') if old is not None else []) if g.position.iloc[-1] != 'K' and g.fantasy_points_ppr.sum() >= 60}
for pid in ids:
    g = cur[cur.player_id == pid] if cur is not None else pd.DataFrame()
    go = old[old.player_id == pid] if old is not None else pd.DataFrame()
    base = g if len(g) else go
    pos = base.position.iloc[-1]
    if pos == 'K':
        if len(g) < 3 and len(go) < 6: continue
    elif len(g) and g.fantasy_points_ppr.sum() < 15 and not (len(go) and go.fantasy_points_ppr.sum() >= 60):
        continue
    wk = [None] * 18
    for _, r in g.iterrows():
        if 1 <= int(r.week) <= last_week:
            wk[int(r.week) - 1] = round(kicker_points(r) if pos == 'K' else float(r.fantasy_points_ppr), 1)
    out.append({'n': base.player_display_name.iloc[-1], 'p': pos, 't': base.team.iloc[-1],
                'pr': round(prior[pid], 2) if pid in prior else round(REPL[pos] * 0.8, 2),
                'rk': 0 if pid in prior else 1, 'g': wk[:WEEKS] + [None] * (18 - WEEKS)})
for t in teams:
    wk = [None] * 18
    for w, v in def_cur.get(t, {}).items(): wk[w - 1] = v
    oldv = list(def_old.get(t, {}).values())
    prior_d = (sum(oldv) + 3 * REPL['DEF']) / (len(oldv) + 3) if oldv else REPL['DEF'] * 0.8
    out.append({'n': TEAM.get(t, t) + ' D/ST', 'p': 'DEF', 't': t, 'pr': round(prior_d, 2), 'rk': 0, 'g': wk[:WEEKS] + [None] * (18 - WEEKS)})
out.sort(key=lambda x: -(sum(v or 0 for v in x['g']) + 4 * x['pr']))
for i, o in enumerate(out): o['id'] = i
with open(os.path.join(OUT, 'players.json'), 'w') as f:
    f.write('[\n' + ',\n'.join(json.dumps(o, separators=(',', ':')) for o in out) + '\n]\n')
games = []
for w in range(1, WEEKS + 1):
    g = sched[sched.week == w].sort_values('kick')
    games.append([[r.away_team, r.home_team, int(r.kick.timestamp() * 1000),
                   None if pd.isna(r.away_score) else int(r.away_score), None if pd.isna(r.home_score) else int(r.home_score)]
                  for r in g.itertuples()])
meta = {'season': season, 'weeks': WEEKS, 'lastWeek': last_week, 'builtAt': int(now.timestamp() * 1000),
        'lock': lock, 'readyAt': ready, 'byes': byes, 'games': games}
json.dump(meta, open(p, 'w'), separators=(',', ':'))
print(f'season {season}: {len(out)} players, {WEEKS} weeks, completed through week {last_week}')
