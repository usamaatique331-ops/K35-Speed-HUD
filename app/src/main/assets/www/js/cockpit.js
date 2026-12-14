/* Tablet cockpit: six telemetry presets (boost/oil, G-force, fuel economy, thermal, chassis, lap timer). */
(function (root) {
  const OBD = (root.OBD = root.OBD || {});
  const A = () => root.__app;
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const G = 9.80665;

  /* ------------------------------------------------------------------ shared state */
  const K = {
    active: false, root: null, view: 0, timer: 0, lastDraw: 0,
    g: { lat: [], lon: [], max: 0, tare: 0, sensor: false, rawLat: 0, speedHist: [], lonNow: 0, latNow: 0 },
    eco: { dist: 0, fuel: 0, buckets: [{ d: 0, f: 0 }], bucketAt: Date.now(), inst: null, lph: null, tick: 0 },
    peakBoost: null,
    lap: loadLap(),
  };
  function loadLap() { try { const l = JSON.parse(localStorage.getItem('sso.lap')); if (l && Array.isArray(l.laps)) return Object.assign({ run: false, acc: 0, t0: 0, s1: null }, l, { run: false, t0: 0 }); } catch (e) { /* ignore */ } return { run: false, acc: 0, t0: 0, s1: null, laps: [] }; }
  const saveLap = () => { try { localStorage.setItem('sso.lap', JSON.stringify({ laps: K.lap.laps, acc: K.lap.run ? 0 : K.lap.acc, s1: K.lap.s1 })); } catch (e) { /* ignore */ } };

  /* ------------------------------------------------------------------ helpers */
  const p2 = (n) => String(n).padStart(2, '0');
  const fmtMs = (ms) => { ms = Math.max(0, ms); const m = Math.floor(ms / 60000), s = Math.floor(ms / 1000) % 60, c = Math.floor(ms / 10) % 100; return p2(m) + ':' + p2(s) + '.' + p2(c); };
  const polar = (r, deg) => { const t = deg * Math.PI / 180; return [100 + r * Math.cos(t), 100 + r * Math.sin(t)]; };
  const f1 = (n) => n.toFixed(1);
  const imp = () => A().S.imperial;

  /* ------------------------------------------------------------------ arc gauge (SVG) */
  function gauge(id, key, o) {
    o = o || {};
    const d = A().DIAL[key], ax = d.ax(imp());
    const mn = ax[0], span = ax[1] - ax[0], step = ax[2], minor = ax[3];
    const sweep = o.sweep || 240, a0 = 90 + (360 - sweep) / 2, R = 72, C = 2 * Math.PI * R, arc = (C * sweep) / 360;
    const red = d.red && d.red(imp());
    const n = Math.round(span / step);
    let t = '';
    const col = (v) => (red && v >= red[0] && v <= red[1] ? 'rd' : '');
    for (let i = 0; i <= n; i++) {
      const v = mn + i * step, a = a0 + (sweep * i * step) / span, p1 = polar(83, a), p2_ = polar(94, a), pl = polar(107, a);
      t += `<line class="tk ${col(v)}" x1="${f1(p1[0])}" y1="${f1(p1[1])}" x2="${f1(p2_[0])}" y2="${f1(p2_[1])}"/>`;
      let lab = String(+v.toFixed(2));
      if (o.endLabels) lab = i === 0 ? o.endLabels[0] : i === n ? o.endLabels[1] : '';
      if (lab) t += `<text class="tl" x="${f1(pl[0])}" y="${f1(pl[1])}" dy=".35em" text-anchor="middle">${lab}</text>`;
      if (i < n) for (let j = 1; j < minor; j++) {
        const vv = v + (j * step) / minor, aa = a0 + (sweep * (i * step + (j * step) / minor)) / span, q1 = polar(83, aa), q2 = polar(89, aa);
        t += `<line class="tk mn ${col(vv)}" x1="${f1(q1[0])}" y1="${f1(q1[1])}" x2="${f1(q2[0])}" y2="${f1(q2[1])}"/>`;
      }
    }
    return `<svg class="cg" viewBox="-18 -18 236 236" data-g="${id}" data-key="${key}" data-sweep="${sweep}" data-arc="${arc.toFixed(1)}" data-c="${C.toFixed(1)}">
      <defs><linearGradient id="gf" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#3a3f4b"/><stop offset=".55" stop-color="#9aa1b0"/><stop offset="1" stop-color="#fff"/></linearGradient></defs>
      <g transform="rotate(${a0} 100 100)" fill="none"><circle class="ctrk" cx="100" cy="100" r="${R}" stroke-dasharray="${arc.toFixed(1)} ${C.toFixed(1)}"/>
      <circle class="cfil" cx="100" cy="100" r="${R}" stroke-dasharray="0 ${C.toFixed(1)}"/></g>
      ${t}<g class="cn"><line x1="${o.big ? 150 : 152}" y1="100" x2="${o.big ? 178 : 180}" y2="100"/></g>
      <text class="gu" x="100" y="${o.big ? 78 : 84}" text-anchor="middle"></text>
      <text class="gv${o.big ? ' bigv' : ''}" x="100" y="${o.big ? 118 : 116}" text-anchor="middle">--</text>
      <text class="gu2" x="100" y="${o.big ? 150 : 142}" text-anchor="middle"></text></svg>`;
  }
  function setGauge(svg, f, val, unit, unit2) {
    const sweep = +svg.dataset.sweep, arc = +svg.dataset.arc, C = svg.dataset.c, a0 = 90 + (360 - sweep) / 2;
    const g = Math.max(0, Math.min(1, f || 0));
    $('.cfil', svg).setAttribute('stroke-dasharray', (arc * g).toFixed(1) + ' ' + C);
    $('.cn', svg).style.transform = `rotate(${(a0 + sweep * g).toFixed(1)}deg)`;
    $('.gv', svg).textContent = val;
    $('.gu', svg).textContent = unit || '';
    $('.gu2', svg).textContent = unit2 || '';
  }
  const gaugePanel = (id, key, name, o, style) => `<div class="panel gp" style="${style || ''}"><div class="gwrap">${gauge(id, key, o)}</div><div class="gname">${name}</div></div>`;

  const statItem = (key, label) => `<div class="stat" data-s="${key}"><div class="sl">${label}:</div><div class="sv"><b>--</b><i></i></div></div>`;
  const statPanel = (items, style) => `<div class="panel statcol" style="${style || ''}">${items.map((x) => statItem(x[0], x[1])).join('')}</div>`;

  /* ------------------------------------------------------------------ views */
  const VIEWS = [
    { id: 'drive', name: 'SPEED & RPM', tab: 'SPEED & RPM', title: 'LIVE SPEED & ENGINE RPM', keys: ['rpm', 'speed', 'ect', 'iat', 'throttle', 'load', 'vbat', 'fuellevel'],
      html: () => `<div class="panel gp" style="grid-column:1;grid-row:1/3"><div class="gwrap">${gauge('rpm', 'rpm', { big: true, sweep: 260 })}</div><div class="gname big">ENGINE RPM</div></div>`
        + `<div class="panel gp" style="grid-column:2;grid-row:1/3"><div class="gwrap">${gauge('spd', 'speed', { big: true, sweep: 260 })}</div><div class="gname big">SPEED</div></div>`
        + statPanel([['ect', 'COOLANT'], ['iat', 'INTAKE'], ['throttle', 'THROTTLE']], 'grid-column:3;grid-row:1') + statPanel([['load', 'ENGINE LOAD'], ['vbat', 'BATTERY'], ['fuellevel', 'FUEL LEVEL']], 'grid-column:3;grid-row:2'),
      cols: '4.3fr 4.3fr 2.4fr' },
    { id: 'boost', name: 'BOOST & OIL', tab: 'BOOST & OIL', title: 'TURBO BOOST & OIL TELEMETRY', keys: ['boost', 'oil', 'oilpres', 'ect', 'iat', 'throttle', 'gear'],
      html: () => `<div class="panel gp" style="grid-column:1;grid-row:1/3"><div class="gwrap">${gauge('boost', 'boost', { big: true, sweep: 260 })}</div><div class="gname big">BOOST</div><div class="peak">PEAK: <b id="peak">--</b></div></div>`
        + gaugePanel('oil', 'oil', 'ENG OIL TEMP', {}, 'grid-column:2;grid-row:1') + gaugePanel('oilpres', 'oilpres', 'ENG OIL PRES', {}, 'grid-column:2;grid-row:2')
        + statPanel([['ect', 'COOLANT'], ['iat', 'INTAKE'], ['throttle', 'THROTTLE']], 'grid-column:3;grid-row:1') + statPanel([['gear', 'GEAR'], ['speed', 'SPEED']], 'grid-column:3;grid-row:2'),
      cols: '5fr 3.6fr 2.4fr' },
    { id: 'gforce', name: 'G-FORCE & ACCEL', tab: 'G-FORCE', title: 'G-FORCE & ACCELERATION TELEMETRY', keys: ['boost', 'throttle', 'ect', 'iat', 'maf'],
      html: () => `<div class="panel chart" style="grid-column:1;grid-row:1/3"><div class="ghead"><div><span>LAT G:</span><b id="glat">--</b></div><div><span>LONG G:</span><b id="glon">--</b></div><div class="r"><span>MAX G:</span><b id="gmax">--</b></div></div>
          <div class="cvwrap"><canvas id="cv"></canvas><canvas id="radar" class="radar"></canvas></div><div class="cap"><b>ACCEL G</b> &bull; ACCELERATION &amp; CORNERING <button class="mini" id="gzero">ZERO</button></div><div class="cap sm" id="gnote"></div></div>`
        + gaugePanel('boost', 'boost', 'BOOST', {}, 'grid-column:2;grid-row:1') + gaugePanel('thr', 'throttle', 'THROTTLE', {}, 'grid-column:2;grid-row:2')
        + statPanel([['ect', 'COOLANT'], ['iat', 'INTAKE'], ['maf', 'MAF']], 'grid-column:3;grid-row:1') + statPanel([['gear', 'GEAR'], ['speed', 'SPEED']], 'grid-column:3;grid-row:2'),
      cols: '5fr 3.6fr 2.4fr' },
    { id: 'fuel', name: 'FUEL & ECONOMY', tab: 'FUEL & ECO', title: 'FUEL ECONOMY & RANGE TELEMETRY', keys: ['fuellevel', 'afr', 'maf'],
      html: () => `<div class="panel chart" style="grid-column:1;grid-row:1/3"><div class="ctitle">FUEL ECON HISTORY</div><div class="cunit" id="eunit">km/L</div><div class="cvwrap"><canvas id="cv"></canvas></div><div class="cap">MIN AGO</div></div>
        <div class="panel bigstat" style="grid-column:2;grid-row:1" id="ereset"><div class="ctitle">AVG ECON</div><div class="bigv"><b id="eavg">--</b></div><div class="bigu" id="eunit2">km/L</div><div class="since">SINCE RESET: <span id="edist">0.0</span> km <em>(tap to reset)</em></div></div>
        <div class="panel gp" style="grid-column:2;grid-row:2"><div class="gwrap">${gauge('range', 'fuellevel', { endLabels: ['E', 'F'], sweep: 200 })}</div><div class="gname">EST RANGE</div></div>
        ${statPanel([['_inst', 'INSTANT'], ['fuellevel', 'FUEL LEVEL'], ['afr', 'AFR']], 'grid-column:3;grid-row:1')}${statPanel([['gear', 'GEAR'], ['speed', 'SPEED']], 'grid-column:3;grid-row:2')}`,
      cols: '5fr 3.6fr 2.4fr' },
    { id: 'thermal', name: 'THERMAL MON', tab: 'THERMAL', title: 'THERMAL & FLUID TELEMETRY', keys: ['ect', 'oil', 'oilpres', 'cat_b1s1', 'transtemp', 'iat', 'amb', 'load'],
      html: () => gaugePanel('t1', 'ect', 'COOLANT TEMP', {}, 'grid-column:1;grid-row:1') + gaugePanel('t2', 'oil', 'ENG OIL TEMP', {}, 'grid-column:2;grid-row:1') + gaugePanel('t3', 'oilpres', 'ENG OIL PRES', {}, 'grid-column:3;grid-row:1')
        + gaugePanel('t4', 'cat_b1s1', 'CATALYST TEMP', {}, 'grid-column:1;grid-row:2') + gaugePanel('t5', 'transtemp', 'TRANS FLUID TEMP', {}, 'grid-column:2;grid-row:2') + gaugePanel('t6', 'iat', 'INTAKE AIR TEMP', {}, 'grid-column:3;grid-row:2')
        + statPanel([['amb', 'AMBIENT'], ['vbat', 'BATTERY'], ['load', 'ENGINE LOAD']], 'grid-column:4;grid-row:1') + statPanel([['gear', 'GEAR'], ['speed', 'SPEED']], 'grid-column:4;grid-row:2'),
      cols: '1fr 1fr 1fr .72fr' },
    { id: 'chassis', name: 'CHASSIS DYNAMICS', tab: 'CHASSIS', title: 'CHASSIS DYNAMICS & BRAKE TELEMETRY', keys: ['speed', 'brakep', 'steer', 'throttle'],
      html: () => `<div class="panel chart" style="grid-column:1;grid-row:1/3"><div class="ctitle l">CORNERING G &amp; YAW</div><div class="cvwrap"><canvas id="cv"></canvas></div>
          <div class="legend"><div><i class="w"></i>LATERAL G (WHITE)</div><div><i class="g"></i>LONGITUDINAL G (GRAY)</div></div><div class="cap sm" id="gnote"></div></div>
        <div class="panel bigstat" style="grid-column:2;grid-row:1"><div class="bigv"><b id="wspd">--</b></div><div class="bigu" id="wunit">km/h</div><div class="ctitle b">WHEEL SPEED</div></div>`
        + gaugePanel('brk', 'brakep', 'BRAKE PRESSURE', {}, 'grid-column:2;grid-row:2')
        + statPanel([['steer', 'STEER'], ['_lat', 'LAT G'], ['_lon', 'LON G']], 'grid-column:3;grid-row:1') + statPanel([['gear', 'GEAR'], ['throttle', 'THROTTLE']], 'grid-column:3;grid-row:2'),
      cols: '5fr 3.6fr 2.4fr' },
    { id: 'lap', name: 'LAP TIMER', tab: 'LAP TIMER', title: 'CHRONOMETER & LAP TIME LOGGER', keys: ['speed', 'ect', 'oil', 'boost', 'throttle'],
      html: () => `<div class="panel lapp" style="grid-column:1;grid-row:1/3"><div class="lapcur"><span class="lt">CURRENT LAP</span><b id="lcur">00:00.00</b></div>
          <div class="lapbtns"><button class="btn pri" id="lstart">START</button><button class="btn" id="llap">LAP</button><button class="btn" id="lsplit">SPLIT</button><button class="btn" id="lreset">RESET</button></div>
          <table class="laps"><thead><tr><th>LAP</th><th>LAP TIME</th><th>SECTOR 1</th><th>SECTOR 2</th><th>STATUS</th></tr></thead><tbody id="ltab"></tbody></table><div class="cap">TIME LOGGER</div></div>
        <div class="panel bigstat" style="grid-column:2;grid-row:1"><div class="bigv"><b id="lspd">--</b></div><div class="bigu" id="lunit">km/h</div><div class="ctitle b">LIVE SPEED</div></div>
        <div class="panel bigstat" style="grid-column:2;grid-row:2"><div class="bigv"><b id="lcount">00</b></div><div class="bestl">BEST <span id="lbest">--:--.--</span></div><div class="ctitle b">TOTAL LAPS</div></div>`
        + statPanel([['ect', 'COOLANT'], ['oil', 'OIL TEMP'], ['boost', 'BOOST']], 'grid-column:3;grid-row:1') + statPanel([['gear', 'GEAR'], ['throttle', 'THROTTLE']], 'grid-column:3;grid-row:2'),
      cols: '5fr 3.6fr 2.4fr' },
  ];

  const BASE_KEYS = ['rpm', 'speed', 'vbat', 'maf', 'lambda', 'fuellevel', 'afr'];

  /* ------------------------------------------------------------------ mount / unmount */
  const LEGACY_TABS = [['engine', 'LIVE DATA'], ['fuel', 'FUEL & EMISSIONS'], ['diag', 'DIAGNOSE'], ['vehicle', 'VEHICLE INFO'], ['settings', 'SETTINGS']];
  function mount(el) {
    K.root = el; K.active = true;
    if (!K.mounted) {
      K.mounted = true;
      el.innerHTML = `<div class="ck-head"><div class="ck-status"><svg viewBox="0 0 24 24" class="ck-car"><path d="M3 16l2-7h14l2 7v3H3zM7 13h10"/></svg><span id="ckst">OBD2 --</span></div>
        <img class="ck-logo" src="img/logo.svg" alt="Swift Sport"><div class="ck-right"><button class="ck-chip" id="ckmil">MIL --</button><span class="ck-clock" id="ckclock">--:--</span></div></div>
        <div class="ck-main"><div class="ck-tabrow"><div class="ck-tabs" id="cktabs">${VIEWS.map((v, i) => `<button data-v="${i}">${v.tab}</button>`).join('')}<span class="tsep"></span>${LEGACY_TABS.map((t) => `<button data-s="${t[0]}">${t[1]}</button>`).join('')}</div>
          <div class="ck-rpm"><div class="rt"><b id="ckrpm">--</b> RPM</div><div class="rbar"><i id="ckrbar"></i><u></u></div></div></div>
          <div class="ck-body" id="ckbody"></div>
          <div class="ck-pager"><button id="ckprev" aria-label="previous">&lsaquo;</button><div id="cktitle"></div><button id="cknext" aria-label="next">&rsaquo;</button></div></div>`;
      const main = document.getElementById('main'), cm = $('.ck-main', el);
      cm.insertBefore(main, $('#ckbody'));                    // legacy screens live inside the cockpit shell
      $$('#cktabs button', el).forEach((b) => { b.onclick = () => { if (b.dataset.s) A().go(b.dataset.s); else { K.view = +b.dataset.v; A().go('dash'); } }; });
      $('#ckprev').onclick = () => { K.view = K.view - 1; A().go('dash'); }; $('#cknext').onclick = () => { K.view = K.view + 1; A().go('dash'); };
      $('#ckmil').onclick = () => A().go('diag');
      $('#ckst').parentNode.onclick = () => A().showConnect();
      let tx = null, ty = 0;
      $('#ckbody').addEventListener('touchstart', (e) => { tx = e.touches[0].clientX; ty = e.touches[0].clientY; }, { passive: true });
      $('#ckbody').addEventListener('touchend', (e) => { if (tx === null) return; const dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty; tx = null; if (Math.abs(dx) > 90 && Math.abs(dx) > Math.abs(dy) * 1.8) setView(K.view + (dx < 0 ? 1 : -1)); }, { passive: true });
      startSensors();
      if (!K.timer) K.timer = setInterval(tick, 100);
    }
    if (A().st.kind === 'demo' && K.eco.buckets.length <= 1 && !K.eco.seeded) { K.eco.seeded = true; K.eco.buckets = [8, 11, 9, 12, 10, 9, 13, 14, 12, 10, 9, 11, 12, 6, 3, 9, 12, 12].map((k) => ({ d: k * 0.1, f: 0.1 })).concat([{ d: 0, f: 0 }]); K.eco.dist = 12.4; K.eco.fuel = 1.17; }
  }
  function unmount() {
    K.active = false; K.mounted = false;
    const main = document.getElementById('main'), nav = document.getElementById('nav');
    if (main && nav) document.body.insertBefore(main, nav);
    if (K.root) K.root.innerHTML = '';
  }
  function highlight(screen) {
    $$('#cktabs button', K.root).forEach((b) => b.classList.toggle('act', screen === 'dash' ? b.dataset.v !== undefined && +b.dataset.v === K.view : b.dataset.s === screen));
    const a = $('#cktabs button.act', K.root), t = $('#cktabs', K.root);
    if (a && t) t.scrollLeft = a.offsetLeft - (t.clientWidth - a.offsetWidth) / 2;
  }
  function showPreset() { setView(K.view); highlight('dash'); }
  function showLegacy(screen) { highlight(screen); }

  function setView(i) {
    const n = VIEWS.length; K.view = ((i % n) + n) % n; A().S.ckView = K.view; A().saveSettings();
    const v = VIEWS[K.view];
    $('#cktitle').innerHTML = `<div class="pt">PRESET ${K.view + 1}<span>&bull;</span>${v.title}</div>`;
    const body = $('#ckbody'); body.style.gridTemplateColumns = v.cols; body.innerHTML = v.html();
    bindView();
    highlight('dash');
    update(true);
    if (A().scheduleRender) A().scheduleRender();
  }

  function bindView() {
    const z = $('#gzero'); if (z) z.onclick = () => { K.g.tare = K.g.rawLat; };
    const er = $('#ereset'); if (er) er.onclick = () => { K.eco.dist = 0; K.eco.fuel = 0; K.eco.buckets = [{ d: 0, f: 0 }]; K.eco.bucketAt = Date.now(); };
    const s = $('#lstart'); if (s) {
      s.onclick = () => { const L = K.lap; if (L.run) { L.acc += Date.now() - L.t0; L.run = false; } else { L.t0 = Date.now(); L.run = true; } saveLap(); update(true); };
      $('#llap').onclick = () => { const L = K.lap; if (!L.run) return; const ms = L.acc + Date.now() - L.t0; L.laps.push({ ms, s1: L.s1 }); L.acc = 0; L.t0 = Date.now(); L.s1 = null; saveLap(); update(true); };
      $('#lsplit').onclick = () => { const L = K.lap; if (L.run && L.s1 == null) L.s1 = L.acc + Date.now() - L.t0; };
      $('#lreset').onclick = () => { K.lap = { run: false, acc: 0, t0: 0, s1: null, laps: [] }; saveLap(); update(true); };
    }
  }

  /* ------------------------------------------------------------------ sensors / sampling */
  let sensorsOn = false;
  function startSensors() {
    if (sensorsOn || !root.addEventListener) return; sensorsOn = true;
    root.addEventListener('devicemotion', (e) => {
      const a = e.accelerationIncludingGravity; if (!a || a.x == null) return;
      K.g.sensor = true; K.g.rawLat = -a.x / G;           // tablet landscape, screen facing the driver: x axis = across the car
    });
  }
  function sampleG() {
    const a = A(), g = K.g, now = Date.now();
    const spd = a.st.connected ? a.val('speed') : null;
    if (spd != null) { g.speedHist.push([now, spd]); while (g.speedHist.length && now - g.speedHist[0][0] > 2500) g.speedHist.shift(); }
    let lon = 0;
    if (g.speedHist.length > 2) { const f = g.speedHist[0], l = g.speedHist[g.speedHist.length - 1], dt = (l[0] - f[0]) / 1000; if (dt > 0.6) lon = ((l[1] - f[1]) / 3.6 / dt) / G; }
    g.lonNow = g.lonNow * 0.6 + lon * 0.4;
    let lat = 0;
    if (a.st.kind === 'demo') lat = 0.5 * Math.sin(now / 2300) * Math.min(1, (spd || 0) / 40);
    else if (g.sensor) lat = g.rawLat - g.tare;
    g.latNow = g.latNow * 0.6 + lat * 0.4;
    g.lat.push(g.latNow); g.lon.push(g.lonNow);
    while (g.lat.length > 100) { g.lat.shift(); g.lon.shift(); }
    g.max = Math.max(g.max * 0.9995, Math.sqrt(g.latNow * g.latNow + g.lonNow * g.lonNow));
  }
  function sampleEco() {
    const a = A(), e = K.eco, now = Date.now();
    if (!a.st.connected) return;
    if (now - e.tick < 1000) return; e.tick = now;
    const spd = a.val('speed'); const fr = a.raw('5E'), maf = a.raw('10');
    let lph = null;
    if (fr != null) lph = fr; else if (maf != null) { const lam = a.val('lambda'); lph = (maf * 3600) / (14.7 * (lam && lam > 0.6 && lam < 1.5 ? lam : 1) * 745); }
    e.lph = lph;
    if (lph != null && spd != null) { e.dist += spd / 3600; e.fuel += lph / 3600; const b = e.buckets[e.buckets.length - 1]; b.d += spd / 3600; b.f += lph / 3600; e.inst = lph > 0.3 ? Math.min(99, spd / lph) : null; }
    if (now - e.bucketAt > 60000) { e.bucketAt = now; e.buckets.push({ d: 0, f: 0 }); while (e.buckets.length > 19) e.buckets.shift(); }
  }
  const kmL = () => (K.eco.fuel > 0.002 ? K.eco.dist / K.eco.fuel : null);
  const ecoUnit = () => (imp() ? 'mpg' : 'km/L');
  const ecoConv = (v) => (v == null ? null : imp() ? v * 2.352 : v);

  function tick() {
    if (!K.active) return;
    sampleG(); sampleEco();
    const now = Date.now(); if (now - K.lastDraw > 90) { K.lastDraw = now; update(); }
  }

  /* ------------------------------------------------------------------ drawing */
  function cv(id) { const c = $('#' + id); if (!c) return null; const w = c.clientWidth, h = c.clientHeight, r = root.devicePixelRatio || 1; if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); } const x = c.getContext('2d'); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, c.width, c.height); x.setTransform(r, 0, 0, r, 0, 0); return { x, w, h }; }
  function drawLines(id, series, lo, hi, step, fmtY) {
    const c = cv(id); if (!c) return; const { x, w, h } = c; const L = 62, B = 26, T = 8, Rr = 8, pw = w - L - Rr, ph = h - B - T;
    x.font = '14px Arial'; x.fillStyle = '#9aa1b0'; x.strokeStyle = '#2b2f39'; x.lineWidth = 1; x.textAlign = 'right';
    for (let v = lo; v <= hi + 1e-6; v += step) { const y = T + ph * (1 - (v - lo) / (hi - lo)); x.beginPath(); x.moveTo(L, y); x.lineTo(L + pw, y); x.stroke(); x.fillText(fmtY(v), L - 8, y + 5); }
    x.textAlign = 'center'; for (let i = 0; i <= 10; i++) { const xx = L + (pw * i) / 10; x.beginPath(); x.moveTo(xx, T); x.lineTo(xx, T + ph); x.stroke(); if (i % 5 === 0) x.fillText(i === 10 ? '0s' : '-' + (10 - i) + 's', xx, h - 6); }
    series.forEach((s) => { x.strokeStyle = s.c; x.lineWidth = s.w; x.lineJoin = 'round'; x.beginPath(); s.d.forEach((v, i) => { const xx = L + (pw * i) / 99 + pw * (100 - s.d.length) / 99, y = T + ph * (1 - (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)); if (i) x.lineTo(xx, y); else x.moveTo(xx, y); }); x.stroke(); });
  }
  function drawRadar(id) {
    const c = cv(id); if (!c) return; const { x, w, h } = c, cx = w / 2, cy = h / 2, R = Math.min(w, h) / 2 - 4;
    x.strokeStyle = '#3a3f4b'; x.lineWidth = 1; [1, 0.66, 0.33].forEach((k) => { x.beginPath(); x.arc(cx, cy, R * k, 0, 7); x.stroke(); });
    x.beginPath(); x.moveTo(cx - R, cy); x.lineTo(cx + R, cy); x.moveTo(cx, cy - R); x.lineTo(cx, cy + R); x.stroke();
    const pts = K.g.lat.map((l, i) => [cx + Math.max(-1, Math.min(1, l)) * R, cy - Math.max(-1, Math.min(1, K.g.lon[i])) * R]);
    x.strokeStyle = '#8b93a5'; x.lineWidth = 2; x.beginPath(); pts.slice(-40).forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]))); x.stroke();
    const p = pts[pts.length - 1]; if (p) { x.fillStyle = '#fff'; x.beginPath(); x.arc(p[0], p[1], 5, 0, 7); x.fill(); }
  }
  function drawBars() {
    const c = cv('cv'); if (!c) return; const { x, w, h } = c, L = 62, B = 36, T = 10, Rr = 10, pw = w - L - Rr, ph = h - B - T;
    const e = K.eco, vals = e.buckets.map((b) => (b.f > 0.0004 ? ecoConv(b.d / b.f) : null));
    const top = imp() ? 70 : 30, avg = ecoConv(kmL());
    x.font = '14px Arial'; x.textAlign = 'right'; x.fillStyle = '#9aa1b0'; x.strokeStyle = '#2b2f39';
    for (let v = 0; v <= top; v += top / 3) { const y = T + ph * (1 - v / top); x.beginPath(); x.moveTo(L, y); x.lineTo(L + pw, y); x.stroke(); x.fillText(String(Math.round(v)), L - 8, y + 5); }
    const n = 19, bw = pw / n;
    for (let i = 0; i < n; i++) {
      const idx = vals.length - n + i; const v = idx >= 0 ? vals[idx] : null; if (v == null) continue;
      const bh = ph * Math.min(1, v / top), g = x.createLinearGradient(0, T + ph - bh, 0, T + ph); g.addColorStop(0, '#d9dce3'); g.addColorStop(1, '#4b505c');
      x.fillStyle = g; x.fillRect(L + i * bw + bw * 0.15, T + ph - bh, bw * 0.7, bh); x.fillStyle = '#f4f5f8'; x.fillRect(L + i * bw + bw * 0.15, T + ph - bh, bw * 0.7, Math.min(8, bh));
    }
    x.textAlign = 'center'; x.fillStyle = '#9aa1b0'; for (let m = 18; m >= 0; m -= 3) x.fillText(String(m), L + (n - 1 - m) * bw + bw / 2, h - 12);
    if (avg != null) { const y = T + ph * (1 - Math.min(1, avg / top)); x.setLineDash([6, 5]); x.strokeStyle = '#fff'; x.lineWidth = 2; x.beginPath(); x.moveTo(L, y); x.lineTo(L + pw, y); x.stroke(); x.setLineDash([]); const t = 'AVG: ' + avg.toFixed(1) + ' ' + ecoUnit(); x.font = 'bold 16px Arial'; const tw = x.measureText(t).width + 18; x.fillStyle = '#14161b'; x.fillRect(L + pw / 2 - tw / 2, y - 14, tw, 28); x.fillStyle = '#fff'; x.fillText(t, L + pw / 2, y + 6); }
  }

  /* ------------------------------------------------------------------ live update */
  function setText(el, t) { if (el && el.textContent !== t) el.textContent = t; }
  function update(force) {
    if (!K.active || !K.root) return;
    const a = A(), st = a.st, root_ = K.root;
    // header
    const conn = st.connected;
    const vb = conn ? a.val('vbat') : null;
    setText($('#ckst'), !conn ? 'OBD2 DISCONNECTED  •  TAP TO CONNECT' : st.kind === 'demo' ? 'DEMO MODE  •  SIMULATED ECU' + (vb != null ? '  •  ' + vb.toFixed(1) + 'V' : '') : 'OBD2 CONNECTED  •  ECU LINK OK' + (vb != null ? '  •  ' + vb.toFixed(1) + 'V' : ''));
    const s = st.status, mil = $('#ckmil'); setText(mil, s ? (s.mil ? 'CHECK ENGINE ' + s.count : 'NO FAULTS') : 'MIL --'); mil.classList.toggle('warn', !!(s && s.mil));
    const d = new Date(); setText($('#ckclock'), p2(d.getHours()) + ':' + p2(d.getMinutes()));
    // rpm
    const rpm = conn ? a.val('rpm') : null;
    setText($('#ckrpm'), rpm == null ? '--' : Math.round(rpm).toLocaleString('en-US'));
    $('#ckrbar').style.width = (rpm == null ? 0 : Math.min(100, (rpm / 8000) * 100)) + '%';
    if (document.documentElement.classList.contains('ckl')) return;
    // gauges
    $$('svg.cg', root_).forEach((svg) => {
      const key = svg.dataset.key, dd = a.DIAL[key], ax = dd.ax(imp());
      const sup = key === 'fuellevel' && svg.dataset.g === 'range' ? true : a.supported(key);
      const v = conn && sup ? a.val(key) : null;
      if (svg.dataset.g === 'range') { rangeGauge(svg, v, ax); return; }
      if (v == null) { setGauge(svg, 0, conn && !sup ? 'N/A' : '--', '', conn && !sup ? 'needs custom PID' : ''); return; }
      const f = a.fmt(key, v), disp = dd.disp(v);
      let txt = f.t; if (key === 'boost') txt = (disp > 0 ? '' : '') + f.t;
      setGauge(svg, (disp - ax[0]) / (ax[1] - ax[0]), txt, '', key === 'boost' ? (imp() ? 'psi' : 'x100kPa / bar') : key === 'rpm' ? 'r/min' : f.u);
      if (key === 'boost') { K.peakBoost = K.peakBoost == null ? disp : Math.max(K.peakBoost, disp); }
    });
    const pk = $('#peak'); if (pk) setText(pk, K.peakBoost == null ? '--' : (K.peakBoost >= 0 ? '+' : '') + K.peakBoost.toFixed(imp() ? 1 : 2));
    // stat cards
    $$('.stat', root_).forEach((el) => {
      const key = el.dataset.s, b = $('b', el), u = $('i', el);
      let t = '--', unit = '', na = false;
      if (key === '_inst') { const v = ecoConv(K.eco.inst); t = v == null ? '--' : v.toFixed(1); unit = ecoUnit(); }
      else if (key === '_lat') { t = (K.g.latNow >= 0 ? '' : '') + K.g.latNow.toFixed(2); unit = 'G'; }
      else if (key === '_lon') { t = K.g.lonNow.toFixed(2); unit = 'G'; }
      else if (!conn) { t = '--'; }
      else if (!a.supported(key)) { t = 'N/A'; na = true; }
      else { const v = a.val(key); if (v != null) { const f = a.fmt(key, v); t = key === 'gear' ? (Math.round(v) <= 0 ? 'N' : String(Math.round(v))) : f.t; unit = key === 'gear' ? '' : f.u; } }
      setText(b, t); setText(u, unit); el.classList.toggle('na', na);
    });
    // view specific
    const vw = VIEWS[K.view].id;
    if (vw === 'gforce') {
      setText($('#glat'), (K.g.latNow >= 0 ? '+' : '') + K.g.latNow.toFixed(2) + ' G'); setText($('#glon'), (K.g.lonNow >= 0 ? '+' : '') + K.g.lonNow.toFixed(2) + ' G'); setText($('#gmax'), K.g.max.toFixed(2) + ' G');
      drawLines('cv', [{ d: K.g.lon, c: '#8b93a5', w: 3 }, { d: K.g.lat, c: '#fff', w: 3.5 }], -1, 1, 0.5, (v) => (v > 0 ? '+' : '') + v.toFixed(1) + 'G'); drawRadar('radar');
      setText($('#gnote'), st.kind === 'demo' ? 'Demo: simulated lateral G. Longitudinal G is calculated from OBD speed.' : K.g.sensor ? 'Lateral G from this device’s motion sensor. Tap ZERO when parked and level.' : 'Lateral G needs a motion sensor (none found on this device). Longitudinal G is calculated from OBD speed.');
    } else if (vw === 'fuel') {
      const av = ecoConv(kmL()); setText($('#eavg'), av == null ? '--' : av.toFixed(1)); setText($('#eunit'), ecoUnit()); setText($('#eunit2'), ecoUnit());
      setText($('#edist'), (imp() ? K.eco.dist * 0.621371 : K.eco.dist).toFixed(1)); const du = $('#edist').nextSibling;
      drawBars();
    } else if (vw === 'chassis') {
      const sp = conn ? a.val('speed') : null; const f = sp == null ? null : a.fmt('speed', sp);
      setText($('#wspd'), f ? f.t : '--'); setText($('#wunit'), f ? f.u : imp() ? 'mph' : 'km/h');
      drawLines('cv', [{ d: K.g.lon, c: '#8b93a5', w: 3 }, { d: K.g.lat, c: '#fff', w: 3.5 }], -1, 1, 0.5, (v) => (v > 0 ? '+' : '') + v.toFixed(1) + 'G');
      setText($('#gnote'), st.kind === 'demo' ? 'Demo data. Steering angle, brake pressure and yaw need custom PIDs or sensors.' : '');
    } else if (vw === 'lap') {
      const sp = conn ? a.val('speed') : null; const f = sp == null ? null : a.fmt('speed', sp);
      setText($('#lspd'), f ? f.t : '--'); setText($('#lunit'), f ? f.u : 'km/h'); setText($('#lcur'), fmtMs(lapNow()));
      const b = $('#lstart'); if (b) { setText(b, K.lap.run ? 'STOP' : 'START'); }
      const best = K.lap.laps.length ? Math.min.apply(null, K.lap.laps.map((l) => l.ms)) : null;
      setText($('#lcount'), p2(K.lap.laps.length)); setText($('#lbest'), best == null ? '--:--.--' : fmtMs(best));
      const rows = K.lap.laps.slice(-4).reverse().map((l, i) => { const n = K.lap.laps.length - i; return `<tr class="${l.ms === best ? 'hi' : ''}"><td>LAP ${p2(n)}</td><td>${fmtMs(l.ms)}</td><td>${l.s1 == null ? '--' : fmtMs(l.s1)}</td><td>${l.s1 == null ? '--' : fmtMs(l.ms - l.s1)}</td><td>${l.ms === best ? '<span class="best">BEST</span>' : ''}</td></tr>`; }).join('');
      const tb = $('#ltab'); if (tb && tb.dataset.h !== rows) { tb.innerHTML = rows || '<tr><td colspan="5" class="none">Press START, then LAP at the line. SPLIT marks sector 1.</td></tr>'; tb.dataset.h = rows; }
    }
  }
  const lapNow = () => K.lap.acc + (K.lap.run ? Date.now() - K.lap.t0 : 0);

  function rangeGauge(svg, v, ax) {
    const a = A(), tank = +a.S.tank || 37, km = kmL() || 10;
    const lvl = v == null ? null : v;
    const rng = lvl == null ? null : (tank * lvl / 100) * km;
    const shown = rng == null ? '--' : String(Math.round(imp() ? rng * 0.621371 : rng));
    setGauge(svg, lvl == null ? 0 : lvl / 100, shown, '', imp() ? 'mi' : 'km');
  }

  OBD.Cockpit = {
    mount, unmount, update, showPreset, showLegacy, get active() { return K.active; },
    keys: () => BASE_KEYS.concat(VIEWS[K.view].keys),
  };
  if (typeof module !== 'undefined') module.exports = OBD;
})(typeof window !== 'undefined' ? window : globalThis);
