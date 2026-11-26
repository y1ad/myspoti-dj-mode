// DJ Mode: a DJ that comments on what plays and suggests songs at a matching BPM.
// Tempos and album facts come from Deezer's public API. The extension API cannot edit the
// queue or play sound, so: the suggestions are a list on Home / song details (a tap plays),
// the comments are short on-screen messages, and the voice is the extension's own page,
// which reads them aloud with the phone's speech synthesis while it is open.
var DEEZER = 'https://api.deezer.com';
var MAX_CANDIDATES = 50;
var SHOWN = 12;
var RECENT_KEEP = 40;
var BPM_CACHE_MAX = 700;
var GREET_EVERY_MS = 6 * 3600 * 1000;

var TEXT = {
  en: {
    title: 'DJ mode',
    sub: 'To mix after this one, around %s BPM',
    hello: 'Hi, I\'m %s. I\'ll comment on what plays and suggest what could come next.',
    intro: ['Now playing "%t", by %a.', 'This is "%t", by %a.', 'Staying with %a: "%t".', 'Here\'s "%t" from %a.'],
    album: 'It\'s from the album "%l"%y.',
    tempo: 'It runs at %s BPM.',
    next: ['To keep the groove, try "%t" by %a next.', 'Next, "%t" by %a would blend right in.'],
    page: {
      title: 'DJ',
      desc: 'Keep this page open and tap the button: I will read aloud what the DJ says between songs.',
      activate: 'Activate voice',
      on: 'Voice on. Keep this page open while you listen.',
      nosupport: 'This phone offers no speech synthesis on this page.',
      hello: 'Voice on',
      lang: 'en-US'
    }
  },
  es: {
    title: 'Modo DJ',
    sub: 'Para mezclar después de esta, cerca de %s BPM',
    hello: 'Hola, soy %s. Te voy comentando lo que suena y sugiriendo qué sigue.',
    intro: ['Ahora suena "%t", de %a.', 'Esta es "%t", de %a.', 'Seguimos con %a: "%t".', 'Aquí va "%t", de %a.'],
    album: 'Es del álbum "%l"%y.',
    tempo: 'Va a %s BPM.',
    next: ['Para mantener el ritmo, sigue con "%t", de %a.', 'De siguiente, "%t", de %a, entra perfecto.'],
    page: {
      title: 'DJ',
      desc: 'Deja esta página abierta y toca el botón: leeré en voz alta lo que el DJ comenta entre canciones.',
      activate: 'Activar voz',
      on: 'Voz activada. Deja esta página abierta mientras escuchas.',
      nosupport: 'Este teléfono no ofrece síntesis de voz en esta página.',
      hello: 'Voz activada',
      lang: 'es-MX'
    }
  }
};

function lang() {
  return String(myspoti.locale || 'en').split('-')[0] === 'es' ? 'es' : 'en';
}
function T() { return TEXT[lang()]; }
function fmt(s, vars) {
  Object.keys(vars).forEach(function (k) { s = s.split('%' + k).join(vars[k]); });
  return s;
}
function pickOne(list) { return list[Math.floor(Math.random() * list.length)]; }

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

// How many songs between comments (the option's value is always the English one).
function chatEvery() {
  var v = String(myspoti.settings.get('chatty') || '');
  if (v.indexOf('5') >= 0) return 5;
  if (v.indexOf('3') >= 0) return 3;
  return 1;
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
  announce(detail, bpm);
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
  return {
    cur: cur,
    best: { title: out[0].c.title, artist: out[0].c.artist },
    items: out.slice(0, SHOWN).map(function (o) {
      return {
        uri: o.c.uri,
        title: o.c.title,
        subtitle: (o.c.artist ? o.c.artist + ' · ' : '') + Math.round(o.b) + ' BPM',
        image: o.c.cover || undefined
      };
    })
  };
}

function section() {
  var p = picks();
  if (!p) return null;
  return [{
    type: 'section',
    title: T().title,
    subtitle: fmt(T().sub, { s: Math.round(p.cur.bpm) }),
    blocks: [{ type: 'tracks', items: p.items }]
  }];
}

// ── The DJ talks ──

// Says [text]: a short message on screen, and to the DJ page, which reads it aloud if it is open.
function say(text) {
  if (myspoti.settings.get('toasts') !== false) {
    try { myspoti.notify(text.length > 200 ? text.slice(0, 197) + '...' : text); } catch (e) {}
  }
  if (myspoti.settings.get('voice') !== false) {
    try { myspoti.page.post({ type: 'say', text: text, lang: T().page.lang }); } catch (e) {}
  }
}

// The comment for the song that just started: who it is, a fact, and what could follow it.
function announce(detail, bpm) {
  var count = Number(store('count', 0)) + 1;
  myspoti.storage.set('count', count);
  var now = Date.now();
  var first = now - Number(store('greeted', 0)) > GREET_EVERY_MS;
  if (!first && (count - 1) % chatEvery() !== 0) return;

  var tx = T();
  var parts = [];
  if (first) {
    myspoti.storage.set('greeted', now);
    parts.push(fmt(tx.hello, { s: String(myspoti.settings.get('name') || 'DJ') }));
  }
  var artist = (detail.artist && detail.artist.name) || '';
  parts.push(fmt(pickOne(tx.intro), { t: detail.title, a: artist }));

  // One fact: the album, or the tempo.
  var album = detail.album && detail.album.title;
  var year = String(detail.release_date || '').slice(0, 4);
  if (album && Math.random() < 0.6) {
    parts.push(fmt(tx.album, { l: album, y: /^\d{4}$/.test(year) ? ' (' + year + ')' : '' }));
  } else if (bpm > 0) {
    parts.push(fmt(tx.tempo, { s: Math.round(bpm) }));
  }

  var p = picks();
  if (p && p.best) parts.push(fmt(pickOne(tx.next), { t: p.best.title, a: p.best.artist }));
  say(parts.join(' '));
}

// The DJ's page: a button (speech needs one tap) and the comments, read aloud as they come.
function pageHtml() {
  var s = T().page;
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<style>body{margin:0;padding:24px;background:#0b0b0f;color:#fff;font:16px system-ui,sans-serif}',
    'h1{font-size:28px;margin:0 0 8px}p{color:#b8b8c4;line-height:1.4}',
    'button{background:#ff4d86;color:#fff;border:0;border-radius:24px;padding:14px 24px;font-size:16px;font-weight:600}',
    '#log{margin-top:20px}#log div{padding:10px 0;border-top:1px solid #26262e}</style></head><body>',
    '<h1 id="t"></h1><p id="d"></p><button id="b"></button><p id="s"></p><div id="log"></div>',
    '<script>(function(){',
    'var S=' + JSON.stringify(s) + ';',
    'var ok="speechSynthesis" in window,armed=false;',
    'var t=document.getElementById("t"),d=document.getElementById("d"),b=document.getElementById("b"),st=document.getElementById("s"),log=document.getElementById("log");',
    't.textContent=S.title;d.textContent=S.desc;b.textContent=S.activate;',
    'if(!ok){st.textContent=S.nosupport;b.style.display="none";}',
    'function speak(text,lang){try{var u=new SpeechSynthesisUtterance(text);u.lang=lang||S.lang;speechSynthesis.speak(u);}catch(e){}}',
    'b.onclick=function(){armed=true;speak(S.hello,S.lang);st.textContent=S.on;b.style.display="none";};',
    'window.addEventListener("message",function(e){var m=e.data;',
    'if(typeof m==="string"){try{m=JSON.parse(m);}catch(x){m={text:m};}}',
    'if(!m||!m.text)return;',
    'var row=document.createElement("div");row.textContent=m.text;log.insertBefore(row,log.firstChild);',
    'if(armed)speak(m.text,m.lang);});',
    '})();</script></body></html>'
  ].join('\n');
}

myspoti.provide('home', function () { return section(); });
myspoti.provide('trackinfo', function () { return section(); });
myspoti.provide('page', function () { return { title: T().page.title, html: pageHtml() }; });

myspoti.on('track', function (track) { load(track); });
myspoti.on('playback', function (e) {
  if (e.type !== 'progress') return;
  if (fill(Date.now() + 2300)) refresh();
});
