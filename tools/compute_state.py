"""Compute the game's state.json from the Game Votes export.
Usage: python3 compute_state.py site/photos.json votes.json site/state.json
votes.json: Airtable list_records output for table tblfdySpAdKTGCmyq (or a plain list of records).
Elo: everyone starts at 1500, K = 24, votes applied in time order (set and main votes alike).
A set has a crowd winner once every photo in it has appeared in at least 3 set-round votes;
the winner is the set photo with the highest Elo.
"""
import json, sys
from collections import defaultdict
from datetime import datetime, timezone

photos_path, votes_path, out_path = sys.argv[1:4]
photos = json.load(open(photos_path))
ids = {p['id'] for p in photos}
raw = json.load(open(votes_path))
recs = raw['records'] if isinstance(raw, dict) else raw

F = dict(wr='fldM9Eloz3K998QnC', lr='fldMgchcMRKhKZ9v6', round='fld1QfEG9rWVXRyTa',
         set='fldQTKu3s3NgCm5rK', t='fldynvgFszV51FtWU', player='fldpi4UYeDhb5SX0A')
votes = []
for r in recs:
    f = r.get('cellValuesByFieldId') or r.get('fields') or {}
    wr, lr = f.get(F['wr']), f.get(F['lr'])
    if wr not in ids or lr not in ids or wr == lr:
        continue
    rnd = f.get(F['round']); rnd = rnd.get('name') if isinstance(rnd, dict) else rnd
    votes.append(dict(w=wr, l=lr, round=rnd, t=f.get(F['t']) or r.get('createdTime') or ''))
votes.sort(key=lambda v: v['t'])

elo = defaultdict(lambda: 1500.0)
games, wins = defaultdict(int), defaultdict(int)
set_games_by_photo = defaultdict(int)
for v in votes:
    a, b = v['w'], v['l']
    ea = 1 / (1 + 10 ** ((elo[b] - elo[a]) / 400))
    elo[a] += 24 * (1 - ea)
    elo[b] -= 24 * (1 - ea)
    games[a] += 1; games[b] += 1; wins[a] += 1
    if v['round'] == 'Set':
        set_games_by_photo[a] += 1; set_games_by_photo[b] += 1

members = defaultdict(list)
for p in photos:
    if p.get('set'):
        members[str(p['set'])].append(p['id'])
set_games, set_winner = {}, {}
for s, m in members.items():
    set_games[s] = sum(set_games_by_photo[i] for i in m) // 2
    if all(set_games_by_photo[i] >= 3 for i in m):
        set_winner[s] = max(m, key=lambda i: elo[i])

ranking = sorted([i for i in ids if games[i] > 0], key=lambda i: -elo[i])
state = dict(updated=datetime.now(timezone.utc).isoformat(timespec='seconds'),
             votes=len(votes), players=len({(r.get('cellValuesByFieldId') or r.get('fields') or {}).get(F['player']) for r in recs}),
             elo={i: round(elo[i], 1) for i in ids if games[i]}, games={i: games[i] for i in ids if games[i]},
             wins={i: wins[i] for i in ids if wins[i]}, setGames=set_games, setWinner=set_winner, ranking=ranking)
json.dump(state, open(out_path, 'w'), separators=(',', ':'))
print('votes', len(votes), 'ranked', len(ranking), 'sets decided', len(set_winner))
