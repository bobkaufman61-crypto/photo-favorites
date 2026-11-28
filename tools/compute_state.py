"""Compute the game's state.json from the Game Votes export.
Usage: python3 compute_state.py site/photos.json votes.json site/state.json
votes.json: Airtable list_records output for table tblfdySpAdKTGCmyq (or a plain list of records).
Bradley-Terry: one strength per photo fitted to all votes at once (set and main votes alike);
order of votes does not matter. A "Neither" vote counts as a loss for both photos
against an imaginary average photo (strength 1).
A set has a crowd winner once every photo in it has appeared in at least 3 set-round votes;
the winner is the set photo with the highest score.
"""
import json, sys, math
from collections import defaultdict
from datetime import datetime, timezone

photos_path, votes_path, out_path = sys.argv[1:4]
photos = json.load(open(photos_path))
ids = {p['id'] for p in photos}
raw = json.load(open(votes_path))
recs = raw['records'] if isinstance(raw, dict) else raw

F = dict(wr='fldM9Eloz3K998QnC', lr='fldMgchcMRKhKZ9v6', round='fld1QfEG9rWVXRyTa',
         set='fldQTKu3s3NgCm5rK', t='fldynvgFszV51FtWU', player='fldpi4UYeDhb5SX0A',
         result='flddCOvXUmvx2xXSv')
votes = []
for r in recs:
    f = r.get('cellValuesByFieldId') or r.get('fields') or {}
    wr, lr = f.get(F['wr']), f.get(F['lr'])
    if wr not in ids or lr not in ids or wr == lr:
        continue
    rnd = f.get(F['round']); rnd = rnd.get('name') if isinstance(rnd, dict) else rnd
    res = f.get(F['result']); res = res.get('name') if isinstance(res, dict) else res
    votes.append(dict(w=wr, l=lr, round=rnd, neither=(res == 'Neither'), t=f.get(F['t']) or r.get('createdTime') or ''))
votes.sort(key=lambda v: v['t'])

# Bradley-Terry strengths. Each photo also gets half a win and half a loss against an
# imaginary average photo (strength 1), so a perfect record on few votes stays finite.
games, wins = defaultdict(int), defaultdict(int)
set_games_by_photo = defaultdict(int)
meets = defaultdict(lambda: defaultdict(int))
neither = defaultdict(int)   # "Neither" votes: a loss for each photo against the imaginary average photo
for v in votes:
    a, b = v['w'], v['l']
    if v['neither']:
        games[a] += 1; games[b] += 1; neither[a] += 1; neither[b] += 1
        continue
    games[a] += 1; games[b] += 1; wins[a] += 1
    meets[a][b] += 1; meets[b][a] += 1
    if v['round'] == 'Set':
        set_games_by_photo[a] += 1; set_games_by_photo[b] += 1
voted = [i for i in ids if games[i]]
strength = {i: 1.0 for i in voted}
for it in range(2000):
    new = {}
    for i in voted:
        expected = (1.0 + neither[i]) / (strength[i] + 1.0)   # imaginary average opponent: once as a prior, plus each Neither
        for j, n in meets[i].items():
            expected += n / (strength[i] + strength[j])
        new[i] = (wins[i] + 0.5) / expected
    gm = math.exp(sum(math.log(x) for x in new.values()) / max(1, len(new)))
    new = {i: x / gm for i, x in new.items()}
    change = max((abs(math.log(new[i] / strength[i])) for i in voted), default=0)
    strength = new
    if change < 1e-7:
        break
# score on the familiar 1500-centered scale: +400 means 10 times the strength
score = {i: 1500 + 400 * math.log10(strength[i]) for i in voted}
members = defaultdict(list)
for p in photos:
    if p.get('set'):
        members[str(p['set'])].append(p['id'])
set_games, set_winner = {}, {}
for s, m in members.items():
    set_games[s] = sum(set_games_by_photo[i] for i in m) // 2
    if all(set_games_by_photo[i] >= 3 for i in m):
        set_winner[s] = max(m, key=lambda i: score.get(i, 1500))

ranking = sorted([i for i in ids if games[i] > 0], key=lambda i: -score[i])
state = dict(updated=datetime.now(timezone.utc).isoformat(timespec='seconds'),
             votes=len(votes), players=len({(r.get('cellValuesByFieldId') or r.get('fields') or {}).get(F['player']) for r in recs}),
             score={i: round(score[i], 1) for i in voted}, games={i: games[i] for i in ids if games[i]},
             wins={i: wins[i] for i in ids if wins[i]}, neither={i: neither[i] for i in ids if neither[i]}, setGames=set_games, setWinner=set_winner, ranking=ranking)
json.dump(state, open(out_path, 'w'), separators=(',', ':'))
print('votes', len(votes), 'ranked', len(ranking), 'sets decided', len(set_winner))
