// Airtable automation step: when a player finishes, recalculate the ranking and publish state.json to GitHub.
// Same Bradley-Terry calculation as tools/compute_state.py. A Neither vote is a loss for both photos against an imaginary average photo.
const cfg = input.config();
if (String(cfg.done) !== '1') {
  console.log('player not finished; nothing to publish');
} else {
  const OWNER = 'bobkaufman61-crypto', REPO = 'photo-favorites', PATH = 'state.json';
  const token = input.secret('GITHUB_TOKEN');
  const photos = await (await fetch('https://' + OWNER + '.github.io/' + REPO + '/photos.json?t=' + Date.now())).json();
  const table = base.getTable('tblfdySpAdKTGCmyq');
  const q = await table.selectRecordsAsync({ fields: ['fldM9Eloz3K998QnC', 'fldMgchcMRKhKZ9v6', 'fld1QfEG9rWVXRyTa', 'fldynvgFszV51FtWU', 'fldpi4UYeDhb5SX0A', 'flddCOvXUmvx2xXSv'] });
  const recs = q.records.map(r => ({
    wr: r.getCellValueAsString('fldM9Eloz3K998QnC'),
    lr: r.getCellValueAsString('fldMgchcMRKhKZ9v6'),
    round: r.getCellValueAsString('fld1QfEG9rWVXRyTa'),
    t: (r.getCellValue('fldynvgFszV51FtWU') || ''),
    player: r.getCellValueAsString('fldpi4UYeDhb5SX0A'),
    neither: r.getCellValueAsString('flddCOvXUmvx2xXSv') === 'Neither'
  }));
  const state = computeState(photos, recs);

  // Write each photo's Elo into the Photos table (field Faceoff Elo); only rows whose value changes.
  const photosTable = base.getTable('tblkU3EgWnzg7hBoZ');
  const ELO = 'fldyC4rpId2SumHDp';
  const pq = await photosTable.selectRecordsAsync({ fields: [ELO] });
  const changes = [];
  for (const r of pq.records) {
    const want = state.score[r.id] != null ? Math.round(state.score[r.id]) : null;
    const have = r.getCellValue(ELO);
    if (want !== (have == null ? null : have)) changes.push({ id: r.id, fields: { [ELO]: want } });
  }
  for (let i = 0; i < changes.length; i += 50) await photosTable.updateRecordsAsync(changes.slice(i, i + 50));
  console.log('Faceoff Elo updated on ' + changes.length + ' photos');

  const json = JSON.stringify(state);
  const api = 'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + PATH;
  const headers = { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'airtable-photo-favorites' };
  const cur = await fetch(api, { headers });
  if (!cur.ok) throw new Error('GitHub read failed: ' + cur.status + ' ' + (await cur.text()).slice(0, 200));
  const sha = (await cur.json()).sha;
  const put = await fetch(api, { method: 'PUT', headers, body: JSON.stringify({
    message: 'Ranking update after a player finished (' + state.votes + ' votes)', content: toBase64(json), sha,
    committer: { name: 'Bob Kaufman', email: OWNER + '@users.noreply.github.com' } }) });
  if (!put.ok) throw new Error('GitHub write failed: ' + put.status + ' ' + (await put.text()).slice(0, 200));
  console.log('published: ' + state.votes + ' votes, ' + state.ranking.length + ' ranked photos');
}

function toBase64(str) {
  const bytes = new TextEncoder().encode(str);
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = bytes[i + 1], c = bytes[i + 2];
    const n = (a << 16) | ((b || 0) << 8) | (c || 0);
    out += A[(n >> 18) & 63] + A[(n >> 12) & 63] + (b === undefined ? '=' : A[(n >> 6) & 63]) + (c === undefined ? '=' : A[n & 63]);
  }
  return out;
}

function computeState(photos, recs) {
  const ids = new Set(photos.map(p => p.id));
  const votes = recs.filter(v => ids.has(v.wr) && ids.has(v.lr) && v.wr !== v.lr)
    .sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  const games = {}, wins = {}, setGamesByPhoto = {}, meets = {}, neither = {};
  const inc = (o, k, n) => { o[k] = (o[k] || 0) + (n || 1); };
  for (const v of votes) {
    if (v.neither) { inc(games, v.wr); inc(games, v.lr); inc(neither, v.wr); inc(neither, v.lr); continue; }
    inc(games, v.wr); inc(games, v.lr); inc(wins, v.wr);
    (meets[v.wr] = meets[v.wr] || {}); (meets[v.lr] = meets[v.lr] || {});
    inc(meets[v.wr], v.lr); inc(meets[v.lr], v.wr);
    if (v.round === 'Set') { inc(setGamesByPhoto, v.wr); inc(setGamesByPhoto, v.lr); }
  }
  const voted = [...ids].filter(i => games[i]);
  let s = {}; for (const i of voted) s[i] = 1;
  for (let it = 0; it < 2000; it++) {
    const n = {};
    for (const i of voted) {
      let expected = (1 + (neither[i] || 0)) / (s[i] + 1);
      for (const j in meets[i]) expected += meets[i][j] / (s[i] + s[j]);
      n[i] = ((wins[i] || 0) + 0.5) / expected;
    }
    let lg = 0; for (const i of voted) lg += Math.log(n[i]);
    const gm = Math.exp(lg / Math.max(1, voted.length));
    let change = 0;
    for (const i of voted) { n[i] /= gm; change = Math.max(change, Math.abs(Math.log(n[i] / s[i]))); }
    s = n;
    if (change < 1e-7) break;
  }
  const score = {}; for (const i of voted) score[i] = 1500 + 400 * Math.log10(s[i]);
  const members = {};
  for (const p of photos) if (p.set) (members[String(p.set)] = members[String(p.set)] || []).push(p.id);
  const setGames = {}, setWinner = {};
  for (const k in members) {
    const m = members[k];
    setGames[k] = Math.floor(m.reduce((a, i) => a + (setGamesByPhoto[i] || 0), 0) / 2);
    if (m.every(i => (setGamesByPhoto[i] || 0) >= 3)) {
      setWinner[k] = m.reduce((best, i) => ((score[i] ?? 1500) > (score[best] ?? 1500) ? i : best), m[0]);
    }
  }
  const round1 = x => Math.round(x * 10) / 10;
  const out = { updated: new Date().toISOString().replace(/\.\d+Z$/, '+00:00'), votes: votes.length,
    players: new Set(recs.map(r => r.player)).size, score: {}, games: {}, wins: {}, neither: {}, setGames, setWinner,
    ranking: voted.slice().sort((a, b) => score[b] - score[a]) };
  for (const i of voted) { out.score[i] = round1(score[i]); out.games[i] = games[i]; if (wins[i]) out.wins[i] = wins[i]; if (neither[i]) out.neither[i] = neither[i]; }
  return out;
}
