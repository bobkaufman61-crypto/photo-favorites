"""Build the game's photo list and resized copies from an Airtable Photos export.
Usage: python3 build_photos.py records.json site_dir
Leaves out Status Withdraw, Delete, Reshoot and Needs edit, photos in the Pano group, and photos with C1 Keyword bob or n907yk. Sets with one remaining photo become singles.
"""
import json, os, sys, hashlib, concurrent.futures as cf, urllib.request
from collections import defaultdict
from PIL import Image

rec_path, site = sys.argv[1], sys.argv[2]
F_NAME, F_NUM, F_PHOTO, F_STATUS, F_SET, F_ROLE = (
    'fldUA14DWfjn3t4AC', 'fldX2vfKiQKGxlYuA', 'fldffsQSeqtCF9XXT',
    'fldz0p88FoiUjAXpf', 'fldzn6vufXNmuiodq', 'fldUJExFm2NErzqVj')
F_GROUPS = 'fldwTy9NVxUPLbpUJ'
F_KEYWORDS = 'fld29osCKOI62ZcOU'
F_STARS = 'fldLsEBFGhrYbz06Y'
SKIP_KEYWORDS = {'bob', 'n907yk'}
os.makedirs(f'{site}/img', exist_ok=True)
os.makedirs(f'{site}/thumb', exist_ok=True)

recs = json.load(open(rec_path))['records']
photos = []
for r in recs:
    f = r['cellValuesByFieldId']
    att = f.get(F_PHOTO) or []
    if not att:
        continue
    status = {c['name'] for c in (f.get(F_STATUS) or [])}
    if status & {'Withdraw', 'Delete', 'Reshoot', 'Needs edit'}:
        continue
    groups = {(g['name'] if isinstance(g, dict) else g) for g in (f.get(F_GROUPS) or [])}
    if 'Pano' in groups:
        continue
    keywords = {(k['name'] if isinstance(k, dict) else k).lower() for k in (f.get(F_KEYWORDS) or [])}
    if keywords & SKIP_KEYWORDS:
        continue
    sets = f.get(F_SET) or []
    role = (f.get(F_ROLE) or {}).get('name') if isinstance(f.get(F_ROLE), dict) else None
    photos.append(dict(id=r['id'], num=f.get(F_NUM) or '', name=f.get(F_NAME) or '',
                       set=(sets[0].get('name') if sets else None), setRec=(sets[0]['id'] if sets else None),
                       role=role, stars=f.get(F_STARS) or 0, url=att[0]['url'], attId=att[0]['id']))

# Sets with a single remaining photo are singles
bySet = defaultdict(list)
for p in photos:
    if p['setRec']:
        bySet[p['setRec']].append(p)
for members in bySet.values():
    if len(members) < 2:
        for p in members:
            p['set'] = None
            p['setRec'] = None

def fetch(p):
    key = hashlib.sha1(p['attId'].encode()).hexdigest()[:12]
    big, small = f'{site}/img/{key}.jpg', f'{site}/thumb/{key}.jpg'
    p['file'] = key
    if os.path.exists(big) and os.path.exists(small):
        im = Image.open(big); p['w'], p['h'] = im.size
        return p
    raw = urllib.request.urlopen(p['url'], timeout=120).read()
    tmp = f'/tmp/dl_{key}.jpg'
    open(tmp, 'wb').write(raw)
    im = Image.open(tmp).convert('RGB')
    a = im.copy(); a.thumbnail((1600, 1600), Image.LANCZOS); a.save(big, quality=82, optimize=True, progressive=True)
    b = im.copy(); b.thumbnail((480, 480), Image.LANCZOS); b.save(small, quality=78, optimize=True)
    p['w'], p['h'] = a.size
    os.remove(tmp)
    return p

errors = []
with cf.ThreadPoolExecutor(12) as ex:
    futs = {ex.submit(fetch, p): p for p in photos}
    for fu in cf.as_completed(futs):
        try:
            fu.result()
        except Exception as e:
            errors.append((futs[fu]['num'], str(e)))

ok = [p for p in photos if 'w' in p]
out = [dict(id=p['id'], num=p['num'], f=p['file'], w=p['w'], h=p['h'],
            set=(int(p['set']) if p['set'] and str(p['set']).isdigit() else (p['set'] or None)),
            role=p['role'], **({'st': p['stars']} if p['stars'] else {})) for p in ok]
out.sort(key=lambda x: x['num'])
json.dump(out, open(f'{site}/photos.json', 'w'), separators=(',', ':'))
print('photos', len(out), 'errors', len(errors), errors[:5])
print('in sets', sum(1 for p in out if p['set']), 'sets', len({p['set'] for p in out if p['set']}))
