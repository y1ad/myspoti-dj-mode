// DJ Mode: songs at a matching BPM to play next. Tempos from Deezer's public API.
// The extension API cannot edit the queue, so the list is shown on Home and under the
// song's details: a tap on a song plays it.
var DEEZER = 'https://api.deezer.com';
var MAX_CANDIDATES = 50;
var SHOWN = 12;
var RECENT_KEEP = 40;
var BPM_CACHE_MAX = 700;

var TEXT = {
  en: { title: 'DJ mode', sub: 'To mix after this one, around %s BPM' },
  es: { title: 'Modo DJ', sub: 'Para mezclar después de esta, cerca de %s BPM' }
};
function tr(key, arg) {
  var lang = String(myspoti.locale || 'en').split('-')[0];
  var s = (TEXT[lang] || TEXT.en)[key];
  return arg === undefined ? s : s.replace('%s', arg);
}

function hasFeature(name) {
  return !!(myspoti.features && myspoti.features.indexOf(name) >= 0);
}

function clean(j) { return j && !j.error ? j : null; }

function get(url) {
  try {
    var r = myspoti.http.get(url, { timeout: 4000 });
    if (!r.ok) return null;
    return clean(r.json());
  } catch (e) { return null; }
}

// Up to 4 requests at once; the answers come in the same order (null when one failed).
function getAll(urls) {
  if (hasFeature('http.all') && urls.length > 1) {
    try {
      var rs = myspoti.http.all(urls.map(function (u) { return { url: u, timeout: 4000 }; }));
      return rs.map(function (r) {
        try { return r.error || !r.ok ? null : clean(r.json()); } catch (e) { return null; }
      });
    } catch (e) { /* falls back below */ }
  }
  return urls.map(get);
}

function store(key, fallback) {
  var v = myspoti.storage.get(key);
  return v === undefined || v === null ? fallback : v;
}

function refresh() {
  try { myspoti.ui.refresh('home'); } catch (e) {}
  try { myspoti.ui.refresh('trackinfo'); } catch (e) {}
}

// How far (as a share of [cur]) a tempo [b] is from [cur], half and double time counted when asked.
function distance(b, cur, half) {
  var d = Math.abs(b - cur);
  if (half) d = Math.min(d, Math.abs(b * 2 - cur), Math.abs(b / 2 - cur));
  return d / cur;
}

function tolerance() {
  var v = String(myspoti.settings.get('range') || '');
  if (v.indexOf('4%') >= 0) return 0.04;
  if (v.indexOf('12%') >= 0) return 0.12;
  return 0.08;
}

// The song playing is known: its Deezer id, its BPM, and the songs that may follow it.
function load(track) {
  var deadline = Date.now() + 2300;
  var detail = null;
  var id = String(track.id || '');
  if (id.indexOf('deezer.') === 0) detail = get(DEEZER + '/track/' + id.slice(7));
  else if (track.isrc) detail = get(DEEZER + '/track/isrc:' + track.isrc);
  if (!detail || !detail.id) {
    myspoti.storage.remove('cur');
    myspoti.storage.remove('cand');
    refresh();
    return;
  }

  var curId = String(detail.id);
  var bpm = Number(detail.bpm) || 0;
  var bpms = store('bpm', {});
  bpms[curId] = bpm;
  var recent = store('recent', []);
  recent.push(curId);
  myspoti.storage.set('recent', recent.slice(-RECENT_KEEP));
  myspoti.storage.set('cur', { id: curId, bpm: bpm, title: detail.title });

  var cands = [];
  var artistId = detail.artist && detail.artist.id;
  if (bpm > 0 && artistId) {
    var lists = getAll([
      DEEZER + '/artist/' + artistId + '/radio?limit=40',
      DEEZER + '/artist/' + artistId + '/top?limit=20'
    ]);
    var seen = {};
    seen[curId] = true;
    lists.forEach(function (l) {
      ((l && l.data) || []).forEach(function (s) {
        if (!s || !s.id || seen[s.id] || s.readable === false) return;
        seen[s.id] = true;
        if (cands.length >= MAX_CANDIDATES) return;
        cands.push({
          id: String(s.id),
          uri: 'deezer:track:' + s.id,
          title: s.title,
          artist: (s.artist && s.artist.name) || '',
          cover: (s.album && (s.album.cover_medium || s.album.cover)) || ''
        });
      });
    });
  }
  myspoti.storage.set('cand', cands);

  // Forget old tempos when the cache grows: keep the candidates' and the current song's.
  if (Object.keys(bpms).length > BPM_CACHE_MAX) {
    var keep = {};
    keep[curId] = bpms[curId];
    cands.forEach(function (c) { if (bpms[c.id] !== undefined) keep[c.id] = bpms[c.id]; });
    bpms = keep;
  }
  myspoti.storage.set('bpm', bpms);
  fill(deadline);
  refresh();
}

// Looks up the BPM of candidates not seen yet, 4 at a time, until [deadline].
function fill(deadline) {
  var cands = store('cand', []);
  var bpms = store('bpm', {});
  var missing = cands.filter(function (c) { return bpms[c.id] === undefined; });
  if (!missing.length) return false;
  var changed = false;
  for (var i = 0; i < missing.length && Date.now() < deadline; i += 4) {
    var batch = missing.slice(i, i + 4);
    var answers = getAll(batch.map(function (c) { return DEEZER + '/track/' + c.id; }));
    batch.forEach(function (c, k) {
      var a = answers[k];
      bpms[c.id] = a ? (Number(a.bpm) || 0) : 0;   // 0: unknown, not asked again
      changed = true;
    });
  }
  if (changed) myspoti.storage.set('bpm', bpms);
  return changed;
}

// The songs to show, best match first, or null when there is nothing to say.
function picks() {
  var cur = store('cur', null);
  if (!cur || !(cur.bpm > 0)) return null;
  var cands = store('cand', []);
  var bpms = store('bpm', {});
  var recent = store('recent', []);
  var tol = tolerance();
  var half = myspoti.settings.get('half') !== false;
  var out = [];
  cands.forEach(function (c) {
    var b = bpms[c.id];
    if (!(b > 0) || c.id === cur.id || recent.indexOf(c.id) >= 0) return;
    var d = distance(b, cur.bpm, half);
    if (d <= tol) out.push({ c: c, b: b, d: d });
  });
  if (!out.length) return null;
  out.sort(function (x, y) { return x.d - y.d; });
  return { cur: cur, items: out.slice(0, SHOWN).map(function (o) {
    return {
      uri: o.c.uri,
      title: o.c.title,
      subtitle: (o.c.artist ? o.c.artist + ' · ' : '') + Math.round(o.b) + ' BPM',
      image: o.c.cover || undefined
    };
  }) };
}

function section() {
  var p = picks();
  if (!p) return null;
  return [{
    type: 'section',
    title: tr('title'),
    subtitle: tr('sub', Math.round(p.cur.bpm)),
    blocks: [{ type: 'tracks', items: p.items }]
  }];
}

myspoti.provide('home', function () { return section(); });
myspoti.provide('trackinfo', function () { return section(); });

myspoti.on('track', function (track) { load(track); });
myspoti.on('playback', function (e) {
  if (e.type !== 'progress') return;
  if (fill(Date.now() + 2300)) refresh();
});
