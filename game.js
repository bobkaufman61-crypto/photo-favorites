{
const HOOK = 'https://hooks.airtable.com/workflows/v1/genericWebhook/applNUEKszhxe6MTG/wflNftJKCObff9soh/wtrPIbEk7N8ZMOl37';
const VERSION = '2';
// Matchup mix, out of 10: inside a set 3, 3-star against 4-star 3, look-alike 2, unstarred against 3-star 2.
// A kind with nothing to offer (for example no look-alike groups yet) is skipped and the others share its turns.
const MIX = { set: 3, three4: 3, look: 2, rise: 2 };
// Sets Bob finds hard to decide come up 4 times as often as other sets.
const HARD_SETS = new Set(['76', '46', '69', '90', '91', '96', '102', '177', '196', '200', '202', '203', '205']);
const BATCH = 10;

const $ = s => document.querySelector(s);
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
};
const rand = n => Math.floor(Math.random() * n);
const weighted = (items, wfn) => {
  let total = 0; const ws = items.map(x => { const w = wfn(x); total += w; return w; });
  let r = Math.random() * total;
  for (let i = 0; i < items.length; i++) { r -= ws[i]; if (r <= 0) return items[i]; }
  return items[items.length - 1];
};

let photos = [], state = { score: {}, games: {}, setGames: {}, setWinner: {} };
let singles = [], sets = {}, setIds = [], byId = {};
let threes = [], fours = [], risers = [], looks = [];
let player = '', session = '', seq = 0, picks = 0;
// used: every photo already shown to this player. No photo comes back until every photo in the game has been shown once.
let current = null, shownAt = 0, queue = [], used = new Set(), busy = false;

const elo = p => state.score[p.id] ?? 1500;
const games = p => state.games[p.id] ?? 0;

async function load() {
  photos = await (await fetch('photos.json', { cache: 'no-cache' })).json();
  try { state = Object.assign(state, await (await fetch('state.json', { cache: 'no-cache' })).json()); } catch (e) {}
  for (const p of photos) {
    if (p.set) (sets[p.set] = sets[p.set] || []).push(p); else singles.push(p);
  }
  setIds = Object.keys(sets);
  byId = Object.fromEntries(photos.map(p => [p.id, p]));
  threes = photos.filter(p => p.st === 3);
  fours = photos.filter(p => p.st === 4);
  // unstarred photos that stand for their set: singles, and set photos not marked Alternate
  risers = photos.filter(p => !p.st && (!p.set || p.role !== 'Alternate'));
  try {
    const g = await (await fetch('lookalike.json', { cache: 'no-cache' })).json();
    looks = g.map(ids => ids.map(i => byId[i]).filter(Boolean)).filter(m => m.length >= 2);
  } catch (e) { looks = []; }
}
const sameSet = (a, b) => a.set && a.set === b.set;

function setRep(id) {
  const win = state.setWinner[id];
  const m = sets[id];
  return (win && m.find(p => p.id === win)) || m[rand(m.length)];
}

const fresh = list => list.filter(p => !used.has(p.id));
function okPair(a, b) {
  return !!(a && b && a.id !== b.id && !used.has(a.id) && !used.has(b.id));
}

function threeFourPair() {
  const T = fresh(threes), F = fresh(fours);
  if (!T.length || !F.length) return null;
  for (let tries = 0; tries < 40; tries++) {
    const a = weighted(T, p => 1 / Math.pow(1 + games(p), 2));
    const b = weighted(F, p => 1 / (1 + games(p)));
    if (!sameSet(a, b) && okPair(a, b)) return { a, b, round: 'Main', set: 0 };
  }
  return null;
}

function risePair() {
  const R = fresh(risers), T = fresh(threes);
  if (!R.length || !T.length) return null;
  for (let tries = 0; tries < 40; tries++) {
    const a = weighted(R, p => 1 / Math.pow(1 + games(p), 2));
    const b = T[rand(T.length)];
    if (!sameSet(a, b) && okPair(a, b)) return { a, b, round: 'Main', set: 0 };
  }
  return null;
}

function lookPair() {
  const L = looks.map(fresh).filter(m => m.length >= 2);
  if (!L.length) return null;
  for (let tries = 0; tries < 40; tries++) {
    const m = L[rand(L.length)];
    const a = weighted(m, p => 1 / (1 + games(p)));
    const rest = m.filter(p => p.id !== a.id && !sameSet(a, p));
    const b = rest[rand(rest.length)];
    if (okPair(a, b)) return { a, b, round: 'Main', set: 0 };
  }
  return null;
}

function setPair() {
  const ids = setIds.filter(s => fresh(sets[s]).length >= 2);
  if (!ids.length) return null;
  for (let tries = 0; tries < 40; tries++) {
    const id = weighted(ids, s => (HARD_SETS.has(s) ? 4 : 1) / (1 + (state.setGames[s] || 0)));
    const m = fresh(sets[id]);
    const a = weighted(m, p => 1 / (1 + games(p)));
    const rest = m.filter(p => p.id !== a.id);
    const b = rest[rand(rest.length)];
    if (okPair(a, b)) return { a, b, round: 'Set', set: Number(id) };
  }
  return null;
}

const MAKERS = { set: () => setIds.length ? setPair() : null, three4: threeFourPair, look: lookPair, rise: risePair };
function tryKinds() {
  const kinds = Object.keys(MIX).slice();
  let pr = null;
  while (!pr && kinds.length) {
    const k = weighted(kinds, x => MIX[x]);
    pr = MAKERS[k]();
    if (!pr) kinds.splice(kinds.indexOf(k), 1);
  }
  return pr;
}
function nextPair() {
  let pr = tryKinds();
  // Every photo that can still make a pair has been shown: start a new round of the whole game.
  // The two photos on screen and the pair waiting behind them stay out of the first pair of the new round.
  if (!pr) {
    const keep = [current, upcoming].filter(Boolean).flatMap(x => [x.a.id, x.b.id]);
    used = new Set(keep);
    pr = tryKinds();
  }
  used.add(pr.a.id); used.add(pr.b.id);
  if (Math.random() < 0.5) [pr.a, pr.b] = [pr.b, pr.a];
  return pr;
}

const imgUrl = p => 'img/' + p.f + '.jpg';
function preload(pr) { for (const p of [pr.a, pr.b]) { const i = new Image(); i.src = imgUrl(p); } }

let upcoming = null;
function show() {
  current = upcoming || nextPair();
  upcoming = nextPair();
  preload(upcoming);
  const sides = [['#left', current.a], ['#right', current.b]];
  for (const [sel, p] of sides) {
    const btn = $(sel), img = btn.querySelector('img');
    btn.classList.remove('chosen');
    btn.classList.add('loading');
    img.onload = () => btn.classList.remove('loading');
    img.src = imgUrl(p);
  }
  $('#neither').classList.remove('chosen');
  shownAt = performance.now();
  busy = false;
}

function choose(side) {
  if (busy || !current) return;
  busy = true;
  const none = side === 'Neither';
  // For "Neither", the left photo is stored as w and the right photo as l; neither one won.
  const win = (side === 'Right') ? current.b : current.a;
  const lose = (side === 'Right') ? current.a : current.b;
  if (!none) $(side === 'Left' ? '#left' : '#right').classList.add('chosen');
  else $('#neither').classList.add('chosen');
  queue.push({ n: ++seq, w: win.num, l: lose.num, wr: win.id, lr: lose.id, side: none ? '' : side,
    result: none ? 'Neither' : 'Picked', round: current.round,
    set: current.set, t: new Date().toISOString(), s: Math.round((performance.now() - shownAt) / 100) / 10 });
  picks++;
  $('#count').textContent = picks === 1 ? '1 pick' : picks + ' picks';
  if (queue.length >= BATCH) flush();
  setTimeout(show, 180);
}

function flush(done) {
  if (!queue.length && !(done && picks)) return;
  const body = new URLSearchParams({ player, session, version: VERSION, votes: JSON.stringify(queue), done: done ? '1' : '0' });
  queue = [];
  let sent = false;
  try { sent = navigator.sendBeacon && navigator.sendBeacon(HOOK, body); } catch (e) {}
  if (!sent) fetch(HOOK, { method: 'POST', mode: 'no-cors', keepalive: true, body }).catch(() => {});
}

function begin() {
  player = $('#name').value.trim().slice(0, 60);
  if (!player) { $('#name').focus(); return; }
  store.set('pf-name', player);
  session = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  $('#start').hidden = true;
  $('#game').hidden = false;
  $('#done').hidden = false;
  $('#toplink').classList.add('ingame');
  show();
}

$('#name').value = store.get('pf-name') || '';
$('#startform').addEventListener('submit', e => { e.preventDefault(); begin(); });
$('#left').addEventListener('click', () => choose('Left'));
$('#right').addEventListener('click', () => choose('Right'));
$('#neither').addEventListener('click', () => choose('Neither'));
document.addEventListener('keydown', e => {
  if ($('#game').hidden) return;
  if (e.key === 'ArrowLeft') choose('Left');
  if (e.key === 'ArrowRight') choose('Right');
  if (e.key === 'ArrowDown') { e.preventDefault(); choose('Neither'); }
});
const finish = e => { if (!picks) return; e && e.preventDefault(); flush(true); location.href = 'top.html?played=1'; };
$('#done').addEventListener('click', finish);
$('#toplink').addEventListener('click', finish);
$('#home').addEventListener('click', e => { flush(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
window.addEventListener('pagehide', () => flush());

$('#go').disabled = true;
load().then(() => { $('#go').disabled = false; })
  .catch(() => { $('#go').textContent = 'Could not load the photos'; });
}
