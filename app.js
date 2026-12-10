/* Neonatal mortality prediction dashboard: D3 choropleth of São Paulo State + side panel of prediction indices. */
(function () {
  'use strict';
  var CFG = window.NN_CONFIG, I = window.NNI, t = I.t, C = window.NNCharts, fmt = C.fmt, PAL = C.PAL;
  var LEVELS = [
    { key: 'mun', file: 'municipios_sp', id: function (p) { return String(p.CD_MUN).slice(0, 6); } },
    { key: 'rs', file: 'regioes_saude_sp', id: function (p) { return p.RS_ID; } },
    { key: 'drs', file: 'drs_sp', id: function (p) { return String(p.DRS_ID); } },
    { key: 'rras', file: 'rras_sp', id: function (p) { return String(p.RRAS_ID); } }
  ];
  var MEASURES = ['exp', 'rate', 'obs', 'oe', 'flag'];
  var FEAT_LBL = function (f) { return t('v.' + f); };
  var S = { basis: 'res', level: 'mun', measure: 'rate', model: 'catboost', year: null, calib: 0, sel: null, scope: 'local', op: 'max_sens_spec' };
  var D = { terr: null, met: null, div: null, geo: {} };
  var svg, gMap, zoom, path, proj;

  // ---------------------------------------------------------------- tooltip
  var tip = document.getElementById('tip');
  window.NNTip = function (ev, html) {
    if (!ev) { tip.hidden = true; return; }
    tip.innerHTML = html; tip.hidden = false;
    var x = ev.clientX + 14, y = ev.clientY + 14, r = tip.getBoundingClientRect();
    if (x + r.width > innerWidth - 8) x = ev.clientX - r.width - 14;
    if (y + r.height > innerHeight - 8) y = ev.clientY - r.height - 14;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  };

  // ---------------------------------------------------------------- static texts
  function applyTexts() {
    document.documentElement.lang = I.locale;
    document.querySelectorAll('[data-t]').forEach(function (el) { el.textContent = t(el.dataset.t); });
    document.title = t('title') + ' · ' + t('state') + ' · Ednei Mendes';
    document.getElementById('back').href = CFG.backUrl;
    var lg = document.getElementById('langs');
    I.LANGS.forEach(function (l) {
      var b = document.createElement('button'); b.type = 'button'; b.textContent = l.toUpperCase();
      b.setAttribute('aria-pressed', l === I.lang); b.onclick = function () { I.setLang(l); }; lg.appendChild(b);
    });
    var f = document.createElement('p'); f.id = 'footer'; f.textContent = t('footer'); document.body.appendChild(f);
  }
  function seg(el, items, cur, on) {
    el.innerHTML = '';
    items.forEach(function (it) {
      var b = document.createElement('button'); b.type = 'button'; b.textContent = it[1]; b.setAttribute('aria-pressed', it[0] === cur);
      b.onclick = function () { el.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', x === b); }); on(it[0]); };
      el.appendChild(b);
    });
  }

  // ---------------------------------------------------------------- data
  function getJSON(u) { return fetch(u).then(function (r) { if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); }); }
  function load() {
    return Promise.all([getJSON(CFG.dataUrl + 'territorios.json'), getJSON(CFG.dataUrl + 'metricas.json'), getJSON(CFG.geoUrl + 'divisoes_sp.json')]
      .concat(LEVELS.map(function (l) { return getJSON(CFG.geoUrl + l.file + '.geojson'); })))
      .then(function (r) {
        D.terr = r[0]; D.met = r[1]; D.div = r[2];
        LEVELS.forEach(function (l, i) { D.geo[l.key] = rewind(r[3 + i]); });
        S.year = String(D.terr.test_year);
      });
  }
  // GeoJSON (RFC 7946) rings are counter-clockwise; d3-geo wants clockwise exteriors, so flip any polygon whose area covers the globe
  function rewind(fc) {
    fc.features.forEach(function (f) {
      var g = f.geometry, polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
      polys.forEach(function (rings) {
        if (d3.geoArea({ type: 'Polygon', coordinates: rings }) > 2 * Math.PI) rings.forEach(function (ring) { ring.reverse(); });
      });
    });
    return fc;
  }
  function parentOf(code, level) { var m = D.div.mun[code]; return level === 'mun' ? code : m ? m[level] : null; }
  function nameOf(id, level) {
    if (level === 'mun') return D.terr.names[id] ? D.terr.names[id][0] : id;
    return (D.div[level] || {})[id] || id;
  }
  var FI = { exp: 0, exp_c: 1, flag: 2, fs80: 3 };
  function aggregate(level, year, model) {
    var out = {}, rows = (D.terr.mun[year] || {})[S.basis] || {};
    Object.keys(rows).forEach(function (code) {
      if (!D.div.mun[code]) return;
      var id = parentOf(code, level); if (!id) return;
      var r = rows[code], m = r[model], o = out[id] || (out[id] = { b: 0, o: 0, e: 0, ec: 0, f: 0, munis: [] });
      o.b += r.b; o.o += r.o; o.e += m[FI.exp]; o.ec += m[FI.exp_c]; o.f += m[FI.flag]; o.munis.push(code);
    });
    return out;
  }
  function value(a, measure) {
    if (!a) return null;
    var e = S.calib ? a.ec : a.e;
    switch (measure) {
      case 'exp': return e;
      case 'rate': return a.b ? 1000 * e / a.b : null;
      case 'obs': return a.o;
      case 'oe': return e > 0 ? a.o / e : null;
      case 'flag': return a.b ? 100 * a.f / a.b : null;
    }
  }
  function fmtM(v, measure) { return v == null ? '–' : measure === 'exp' ? fmt(v, 1) : measure === 'obs' ? fmt(v, 0) : measure === 'oe' ? fmt(v, 2) : measure === 'flag' ? fmt(v, 1) + '%' : fmt(v, 2); }

  // ---------------------------------------------------------------- map
  function initMap() {
    svg = d3.select('#map'); gMap = svg.append('g');
    zoom = d3.zoom().scaleExtent([1, 14]).on('zoom', function (ev) { gMap.attr('transform', ev.transform); gMap.selectAll('text.lbl').attr('font-size', 10 / ev.transform.k); });
    svg.call(zoom).on('dblclick.zoom', null);
    addEventListener('resize', function () { drawMap(true); });
  }
  function fitProjection() {
    var el = document.getElementById('mapWrap'), w = el.clientWidth, h = el.clientHeight;
    var panel = document.body.classList.contains('panel-on') && innerWidth > 820 ? document.getElementById('panel').offsetWidth + 24 : 0;
    var left = innerWidth > 820 ? 330 : 10, top = innerWidth > 820 ? 90 : 10;
    svg.attr('viewBox', '0 0 ' + w + ' ' + h);
    proj = d3.geoMercator().fitExtent([[left, top], [w - panel - 16, h - 20]], D.geo.mun);
    path = d3.geoPath(proj);
  }
  function drawMap(refit) {
    if (refit || !path) fitProjection();
    var L = LEVELS.find(function (l) { return l.key === S.level; });
    var agg = aggregate(S.level, S.year, S.model);
    var feats = D.geo[S.level].features;
    var vals = feats.map(function (f) { return value(agg[L.id(f.properties)], S.measure); }).filter(function (v) { return v != null && isFinite(v); });
    var q = d3.scaleQuantile().domain(vals).range(PAL);
    var sel = gMap.selectAll('path.area').data(feats, function (f) { return S.level + L.id(f.properties); });
    sel.exit().remove();
    sel.enter().append('path').attr('class', 'area').attr('fill', 'rgba(255,198,196,.08)')
      .on('mousemove', function (ev, f) { hover(ev, L.id(f.properties), agg); })
      .on('mouseleave', function () { NNTip(null); })
      .on('click', function (ev, f) { select(L.id(f.properties)); })
      .merge(sel).attr('d', path)
      .classed('sel', function (f) { return S.sel === L.id(f.properties); })
      .on('mousemove', function (ev, f) { hover(ev, L.id(f.properties), agg); })
      .transition().duration(450)
      .attr('fill', function (f) { var v = value(agg[L.id(f.properties)], S.measure); return v == null || !isFinite(v) ? 'rgba(255,198,196,.06)' : q(v); });
    // mesh of the coarser level over municipalities
    gMap.selectAll('path.mesh').remove();
    if (S.level === 'mun') gMap.append('path').attr('class', 'mesh').datum({ type: 'FeatureCollection', features: D.geo.rs.features }).attr('d', path);
    gMap.selectAll('text.lbl').remove();
    if (S.level === 'drs' || S.level === 'rras') {
      gMap.selectAll('text.lbl').data(feats).enter().append('text').attr('class', 'lbl')
        .attr('transform', function (f) { return 'translate(' + path.centroid(f) + ')'; })
        .text(function (f) { var id = L.id(f.properties); return S.level === 'rras' ? id : nameOf(id, 'drs'); });
    }
    legend(q, vals);
    document.getElementById('btnReset').hidden = !S.sel;
  }
  function legend(q, vals) {
    var el = document.getElementById('legend'), th = q.quantiles ? q.quantiles() : [];
    var ticks = [d3.min(vals)].concat(th);
    el.innerHTML = '<div class="ttl">' + t('m.' + S.measure) + ' · ' + C.LBL[S.model] + ' · ' + S.year + '</div>' +
      '<div class="bar">' + PAL.map(function (c) { return '<span style="background:' + c + '"></span>'; }).join('') + '</div>' +
      '<div class="ticks">' + ticks.map(function (v) { return '<span>' + fmtM(v, S.measure) + '</span>'; }).join('') + '</div>' +
      '<div class="sub">' + t('legend.q') + ' · ' + t('lvl.' + S.level) + ' · ' + t('basis.' + S.basis) + ' · ' + (S.calib ? t('calib.sig') : t('calib.native')) + '</div>';
  }
  function hover(ev, id, agg) {
    var a = agg[id];
    if (!a) { NNTip(ev, '<b>' + nameOf(id, S.level) + '</b>'); return; }
    var e = S.calib ? a.ec : a.e;
    NNTip(ev, '<b>' + nameOf(id, S.level) + '</b>' +
      row(t('t.births'), fmt(a.b, 0)) + row(t('t.exp'), fmt(e, 1)) + row(t('t.obs'), fmt(a.o, 0)) +
      row(t('t.rate'), fmt(1000 * e / a.b, 2)) + row('O/E', e ? fmt(a.o / e, 2) : '–') + row(t('t.flag'), fmt(a.f, 0)));
  }
  function row(k, v) { return '<div class="r"><span>' + k + '</span><span>' + v + '</span></div>'; }
  function select(id) {
    S.sel = S.sel === id ? null : id;
    drawMap(); renderPanel();
    if (S.sel) {
      var L = LEVELS.find(function (l) { return l.key === S.level; });
      var f = D.geo[S.level].features.find(function (x) { return L.id(x.properties) === S.sel; });
      if (f) zoomTo(f);
    } else resetZoom();
  }
  function zoomTo(f) {
    var b = path.bounds(f), el = document.getElementById('mapWrap'), w = el.clientWidth, h = el.clientHeight;
    var panel = document.body.classList.contains('panel-on') && innerWidth > 820 ? document.getElementById('panel').offsetWidth + 24 : 0;
    var cw = w - panel - 330, cx = 330 + cw / 2, cy = h / 2 + 30;
    var k = Math.min(6, .6 / Math.max((b[1][0] - b[0][0]) / cw, (b[1][1] - b[0][1]) / h));
    k = Math.max(1, k);
    svg.transition().duration(750).call(zoom.transform, d3.zoomIdentity.translate(cx, cy).scale(k).translate(-(b[0][0] + b[1][0]) / 2, -(b[0][1] + b[1][1]) / 2));
  }
  function resetZoom() { svg.transition().duration(650).call(zoom.transform, d3.zoomIdentity); }

  // ---------------------------------------------------------------- controls
  function initControls() {
    seg(document.getElementById('segLevel'), LEVELS.map(function (l) { return [l.key, t('lvl.' + l.key)]; }), S.level, function (v) { S.level = v; S.sel = null; resetZoom(); drawMap(); renderPanel(); });
    seg(document.getElementById('segBasis'), [['res', t('basis.res')], ['occ', t('basis.occ')]], S.basis, function (v) { S.basis = v; drawMap(); renderPanel(); });
    seg(document.getElementById('segCalib'), [[0, t('calib.native')], [1, t('calib.sig')]], S.calib, function (v) { S.calib = v; drawMap(); renderPanel(); });
    var sm = document.getElementById('selMeasure');
    MEASURES.forEach(function (m) { sm.add(new Option(t('m.' + m), m, false, m === S.measure)); });
    sm.onchange = function () { S.measure = sm.value; drawMap(); };
    var sd = document.getElementById('selModel');
    C.ORDER.forEach(function (m) { sd.add(new Option(D.met.models[m].label, m, false, m === S.model)); });
    sd.onchange = function () { S.model = sd.value; drawMap(); renderPanel(); };
    var sy = document.getElementById('selYear');
    D.terr.years.slice().reverse().forEach(function (y) { sy.add(new Option(String(y), String(y), false, String(y) === S.year)); });
    sy.onchange = function () { S.year = sy.value; drawMap(); renderPanel(); };
    document.getElementById('btnReset').onclick = function () { select(S.sel); };
    var bp = document.getElementById('btnPanel');
    bp.onclick = function () {
      var on = !document.body.classList.contains('panel-on'); document.body.classList.toggle('panel-on', on); bp.setAttribute('aria-pressed', on);
      setTimeout(function () { drawMap(true); }, 460);
    };
    document.querySelectorAll('[data-open]').forEach(function (b) { b.onclick = function () { openSheet(b.dataset.open); }; });
    document.querySelector('[data-close]').onclick = closeSheet;
    document.getElementById('sheet').addEventListener('click', function (e) { if (e.target.id === 'sheet') closeSheet(); });
    addEventListener('keydown', function (e) { if (e.key === 'Escape') closeSheet(); });
  }

  // ---------------------------------------------------------------- side panel
  function card(body, title, desc) {
    var c = document.createElement('section'); c.className = 'card';
    c.innerHTML = '<h3><span class="dot"></span>' + title + '</h3>' + (desc ? '<p class="desc">' + desc + '</p>' : '');
    body.appendChild(c); return c;
  }
  function holder(c) { var d = document.createElement('div'); c.appendChild(d); return d; }
  function renderPanel() {
    var body = document.getElementById('panelBody'), M = D.met.models, mm = M[S.model], ty = D.met.test_year;
    body.innerHTML = '';
    // territory
    var agg = aggregate(S.level, S.year, S.model), a, title, pathTxt;
    if (S.sel && agg[S.sel]) { a = agg[S.sel]; title = nameOf(S.sel, S.level); }
    else {
      a = { b: 0, o: 0, e: 0, ec: 0, f: 0, munis: [] };
      Object.keys(agg).forEach(function (k) { var x = agg[k]; a.b += x.b; a.o += x.o; a.e += x.e; a.ec += x.ec; a.f += x.f; a.munis = a.munis.concat(x.munis); });
      title = t('state');
    }
    if (S.sel && S.level === 'mun') {
      var dv = D.div.mun[S.sel];
      pathTxt = dv ? 'DRS ' + dv.drs + ' · ' + nameOf(dv.drs, 'drs') + ' · ' + nameOf(dv.rras, 'rras') + ' · ' + nameOf(dv.rs, 'rs') : '';
    } else pathTxt = t('lvl.' + S.level) + ' · ' + a.munis.length + ' ' + t('lvl.mun').toLowerCase();
    var e = S.calib ? a.ec : a.e;
    var tc = card(body, '', ''); tc.classList.add('terr');
    tc.innerHTML = '<h2>' + title + '</h2><div class="path">' + pathTxt + ' · ' + S.year + ' · ' + mm.label + '</div>' +
      '<div class="kpis">' +
      kpi(fmt(a.b, 0), t('t.births')) + kpi(fmt(e, 1), t('t.exp')) + kpi(fmt(a.o, 0), t('t.obs')) +
      kpi(fmt(1000 * e / a.b, 2), t('t.rate')) + kpi(e ? fmt(a.o / e, 2) : '–', t('t.oe')) + kpi(fmt(a.f, 0), t('t.flag')) + '</div>';
    var bl = holder(tc); C.bullet(bl, a.o, e);
    var nt = document.createElement('p'); nt.className = 'note'; nt.textContent = t('t.bullet'); tc.appendChild(nt);
    if (S.sel && S.level === 'mun' && String(S.year) === String(ty)) {
      var au = mm.muni_auc[S.sel]; var p2 = document.createElement('p'); p2.className = 'note';
      p2.textContent = t('t.auc') + ': ' + (au != null ? fmt(au, 3) : t('t.na')); tc.appendChild(p2);
    }
    var p3 = document.createElement('p'); p3.className = 'note';
    p3.textContent = (S.year === '2024' ? t('t.val') + ' ' : '') + (S.year === '2025' ? t('t.prelim') : ''); if (p3.textContent.trim()) tc.appendChild(p3);

    // pulse
    var pc = card(body, t('c.pulse'), t('c.pulse.d', { y: ty }));
    var sg = document.createElement('div'); sg.className = 'seg'; pc.appendChild(sg);
    seg(sg, [['local', t('scope.local')], ['external', t('scope.external')]], S.scope, function (v) { S.scope = v; renderPanel(); });
    var ev = mm[S.scope], pt = ev.points[S.op];
    C.gauges(holder(pc), [
      { label: 'AUROC', value: ev.auroc, min: .5, sub: ev.auroc_ci ? '[' + fmt(ev.auroc_ci[0], 3) + '–' + fmt(ev.auroc_ci[1], 3) + ']' : '' },
      { label: 'AUPRC', value: ev.auprc, min: 0, sub: ev.auprc_ci ? '[' + fmt(ev.auprc_ci[0], 3) + '–' + fmt(ev.auprc_ci[1], 3) + ']' : '' },
      { label: t('sens'), value: pt.sensitivity, min: 0, sub: t('op.' + S.op) }]);
    var kp = document.createElement('div'); kp.className = 'kpis'; kp.style.marginTop = '6px';
    kp.innerHTML = kpi(fmt(pt.specificity, 3), t('spec')) + kpi(fmt(pt.ppv, 3), t('ppv')) + kpi(fmt(pt.flagged * 100, 1) + '%', t('flagged')) +
      kpi(fmt(ev.cal_intercept, 3), t('calint')) + kpi(fmt(ev.cal_slope, 3), t('calslope')) + kpi(fmt(ev.scaled_brier, 3), t('brier'));
    pc.appendChild(kp);

    // race
    var rc = card(body, t('c.race'), t('c.race.d'));
    var sc = S.scope;
    C.radar(holder(rc), [
      { label: 'AUROC', get: function (m) { return m[sc].auroc; } },
      { label: 'AUPRC', get: function (m) { return m[sc].auprc; } },
      { label: t('sens'), get: function (m) { return m[sc].points[S.op].sensitivity; } },
      { label: t('ppv'), get: function (m) { return m[sc].points[S.op].ppv; } },
      { label: t('brier'), get: function (m) { return m[sc].scaled_brier; } },
      { label: t('calslope'), get: function (m) { return -Math.abs(1 - m[sc].cal_slope); } }
    ], M, S.model);

    // waffle
    var wc = card(body, t('c.waffle'), t('c.waffle.d'));
    var sg2 = document.createElement('div'); sg2.className = 'seg'; wc.appendChild(sg2);
    seg(sg2, ['default_0.5', 'max_sens_spec', 'fixed_sens_0.80'].map(function (k) { return [k, t('op.' + k)]; }), S.op, function (v) { S.op = v; renderPanel(); });
    var boost = Math.max(1, Math.round(40 / Math.max(1, 1000 * ev.prevalence)));
    C.waffle(holder(wc), pt, { tp: t('w.tp'), fn: t('w.fn'), fp: t('w.fp'), tn: t('w.tn') }, boost);
    var wn = document.createElement('p'); wn.className = 'note';
    wn.textContent = t('w.note', { tp: fmt(pt.tp, 0), fn: fmt(pt.fn, 0), fp: fmt(pt.fp, 0), n: fmt(ev.n, 0) }) + ' (×' + boost + ')';
    wc.appendChild(wn);

    // curves
    var cc = card(body, t('c.curves'), t('c.curves.d'));
    C.curves(holder(cc), M, S.scope, S.model, { fpr: t('fpr'), recall: t('recall'), precision: t('precision') });
    // shap
    if (mm.shap) {
      var hc = card(body, t('c.shap'), t('c.shap.d')); var lbl = {};
      Object.keys(mm.shap).forEach(function (f) { lbl[f] = FEAT_LBL(f); });
      C.shapDots(holder(hc), M, lbl, S.model);
    }
    // calibration
    var kc = card(body, t('c.cal'), t('c.cal.d'));
    C.calibration(holder(kc), M, S.scope, S.model, { treatall: t('treatall'), netbenefit: t('netbenefit') });
    // swarm
    var pm = mm.per_muni;
    var wc2 = card(body, t('c.swarm'), t('c.swarm.d', { m: fmt(pm.median, 3), q1: fmt(pm.q1, 3), q3: fmt(pm.q3, 3), n: pm.evaluable, t: pm.total }));
    var births = {}, rows = D.terr.mun[String(ty)].occ;
    Object.keys(rows).forEach(function (c) { births[c] = rows[c].b; });
    C.swarm(holder(wc2), mm.muni_auc, births, D.terr.names, S.sel ? (S.level === 'mun' ? [S.sel] : a.munis) : null, function (code) {
      if (S.level !== 'mun') { S.level = 'mun'; seg(document.getElementById('segLevel'), LEVELS.map(function (l) { return [l.key, t('lvl.' + l.key)]; }), 'mun', function (v) { S.level = v; S.sel = null; resetZoom(); drawMap(); renderPanel(); }); }
      S.sel = null; select(code);
    });
    // fairness
    var fc = card(body, t('c.fair'), t('c.fair.d'));
    C.dumbbell(holder(fc), ['race', 'education', 'age'].map(function (g) {
      var f = mm.fairness[g][S.op];
      return { label: t('f.' + g), g: f.group, r: f.reference, gl: t('f.' + g + '.g'), rl: t('f.' + g + '.r') };
    }));
    var fl = document.createElement('div'); fl.className = 'legend-inline';
    fl.innerHTML = '<span><i style="background:' + PAL[0] + '"></i>' + t('f.race.r') + ' / ' + t('f.education.r') + ' / ' + t('f.age.r') + '</span><span><i style="background:' + PAL[4] + '"></i>' + t('f.race.g') + ' / ' + t('f.education.g') + ' / ' + t('f.age.g') + '</span>';
    fc.appendChild(fl);
    // timing
    var tmc = card(body, t('c.timing'), t('c.timing.d', { y: ty }));
    C.radialBars(holder(tmc), ['<1 day', '1-7 days', '8-28 days'].map(function (k) { return { label: t('tm.' + k), v: mm.timing[k].detected || 0, n: mm.timing[k].deaths }; }));
  }
  function kpi(v, l) { return '<div class="kpi"><b>' + v + '</b><span>' + l + '</span></div>'; }

  // ---------------------------------------------------------------- sheets
  var sheet = document.getElementById('sheet'), sb = document.getElementById('sheetBody');
  function openSheet(k) { sb.innerHTML = ''; ({ calc: renderCalc, dbx: renderDbx, paper: renderPaper })[k](); sheet.hidden = false; sheet.querySelector('[data-close]').focus(); }
  function closeSheet() { sheet.hidden = true; }

  function renderCalc() {
    var W = D.met.lr_weights, prev = D.met.models.logistic_regression.local.prevalence;
    sb.innerHTML = '<h2>' + t('calc.t') + '</h2><p class="lead">' + t('calc.d') + '</p>';
    var wrap = document.createElement('div'); wrap.className = 'calc'; sb.appendChild(wrap);
    var fields = document.createElement('div'); fields.className = 'fields'; wrap.appendChild(fields);
    var st = { PESO: 3200, SEMAGESTAC: 39, APGAR1: 8, APGAR5: 9, IDADEMAE: 27, PARTO: '2', IDANOMAL: '2', LOCNASC: '1' };
    var presets = document.createElement('div'); presets.className = 'presets'; fields.appendChild(presets);
    [['calc.term', st], ['calc.preterm', { PESO: 850, SEMAGESTAC: 26, APGAR1: 4, APGAR5: 7, IDADEMAE: 19, PARTO: '2', IDANOMAL: '2', LOCNASC: '1' }],
      ['calc.anom', { PESO: 2600, SEMAGESTAC: 37, APGAR1: 3, APGAR5: 5, IDADEMAE: 33, PARTO: '2', IDANOMAL: '1', LOCNASC: '1' }]].forEach(function (p) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'chip'; b.textContent = t(p[0]);
      b.onclick = function () { Object.assign(st, p[1]); sync(); }; presets.appendChild(b);
    });
    var ranges = { PESO: [300, 5500, 10], SEMAGESTAC: [20, 44, 1], APGAR1: [0, 10, 1], APGAR5: [0, 10, 1], IDADEMAE: [12, 50, 1] };
    var inputs = {};
    Object.keys(ranges).forEach(function (k) {
      var f = document.createElement('div'); f.className = 'f';
      f.innerHTML = '<label><span>' + t('v.' + k) + '</span><output></output></label><input type="range" min="' + ranges[k][0] + '" max="' + ranges[k][1] + '" step="' + ranges[k][2] + '">';
      var inp = f.querySelector('input'); inp.oninput = function () { st[k] = +inp.value; update(); };
      inputs[k] = inp; fields.appendChild(f);
    });
    var segs = {};
    [['PARTO', ['1', '2']], ['IDANOMAL', ['2', '1']], ['LOCNASC', ['1', '2', '3']]].forEach(function (p) {
      var f = document.createElement('div'); f.className = 'f'; f.innerHTML = '<label><span>' + t('v.' + p[0]) + '</span></label>';
      var sgd = document.createElement('div'); sgd.className = 'seg'; f.appendChild(sgd); fields.appendChild(f); segs[p[0]] = [sgd, p[1]];
    });
    var out = document.createElement('div'); out.className = 'risk card'; wrap.appendChild(out);
    function sync() {
      Object.keys(inputs).forEach(function (k) { inputs[k].value = st[k]; });
      Object.keys(segs).forEach(function (k) { seg(segs[k][0], segs[k][1].map(function (v) { return [v, t('v.' + k + '.' + v)]; }), st[k], function (v) { st[k] = v; update(); }); });
      update();
    }
    function update() {
      Object.keys(inputs).forEach(function (k) { inputs[k].previousElementSibling.querySelector('output').textContent = fmt(st[k], 0); });
      var z = W.intercept;
      Object.keys(W.mean).forEach(function (k) { z += W.coef['continuous__' + k] * ((st[k] - W.mean[k]) / W.scale[k]); });
      ['LOCNASC', 'IDANOMAL', 'PARTO'].forEach(function (k) { var c = W.coef['categorical__' + k + '_' + st[k]]; if (c != null) z += c; });
      var p = 1 / (1 + Math.exp(-z));
      var flags = ['default_0.5', 'max_sens_spec', 'fixed_sens_0.80'].map(function (k) { return '<span class="' + (p >= W.thresholds[k] ? 'on' : '') + '">' + t('op.' + k) + '</span>'; }).join('');
      out.innerHTML = '<div class="muted">' + t('calc.risk') + '</div><div class="big">' + fmt(p * 100, p < .01 ? 2 : 1) + '%</div>' +
        '<div class="muted">' + t('calc.base', { x: fmt(p / prev, 1), p: fmt(prev * 100, 2) + '%' }) + '</div><div class="ring"></div>' +
        '<div class="muted">' + t('calc.flag') + '</div><div class="flags">' + flags + '</div>';
      riskBar(out.querySelector('.ring'), p, prev, W.thresholds);
    }
    sync();
  }

  // log-scale risk bar from 0.01% to 100% with the state average and the three thresholds
  function riskBar(el, p, prev, thr) {
    var w = 380, h = 86, s = d3.select(el).html('').append('svg').attr('viewBox', '0 0 ' + w + ' ' + h).style('width', '100%');
    var x = d3.scaleLog().domain([1e-4, 1]).range([10, w - 10]).clamp(true);
    var gid = 'rk' + Math.random().toString(36).slice(2);
    var g = s.append('defs').append('linearGradient').attr('id', gid);
    PAL.forEach(function (c, i) { g.append('stop').attr('offset', (i / 6 * 100) + '%').attr('stop-color', c); });
    s.append('rect').attr('x', 10).attr('y', 34).attr('width', w - 20).attr('height', 14).attr('rx', 7).attr('fill', 'url(#' + gid + ')');
    s.append('g').attr('class', 'axis').attr('transform', 'translate(0,52)').call(d3.axisBottom(x).tickValues([1e-4, 1e-3, 1e-2, .1, 1]).tickFormat(d3.format('.2~%')).tickSize(3));
    [['avg', prev, '#fff'], ['op.max_sens_spec', thr.max_sens_spec, PAL[1]], ['op.fixed_sens_0.80', thr['fixed_sens_0.80'], PAL[2]], ['op.default_0.5', .5, PAL[3]]].forEach(function (m, i) {
      s.append('line').attr('x1', x(m[1])).attr('x2', x(m[1])).attr('y1', 30).attr('y2', 52).attr('stroke', m[2]).attr('stroke-width', 1.5).attr('stroke-dasharray', '2 2');
      s.append('text').attr('x', x(m[1])).attr('y', i % 2 ? 26 : 18).attr('text-anchor', 'middle').attr('font-size', 8.5).attr('fill', m[2])
        .text(m[0] === 'avg' ? 'SP' : t(m[0]));
    });
    s.append('circle').attr('cy', 41).attr('r', 9).attr('fill', '#fff').attr('stroke', PAL[6]).attr('stroke-width', 3).attr('cx', x(prev))
      .transition().duration(600).ease(d3.easeCubicOut).attr('cx', x(Math.max(1e-4, p)));
  }

  var FILES = [
    ['00_ingest_opendatasus.py', 'f.00'], ['01_pipeline_dlt.py', 'f.01'], ['02_train_models.py', 'f.02'], ['03_score_batch.py', 'f.03'],
    ['neonatal_core.py', 'f.core'], ['job.json', 'f.job'], ['pipeline.json', 'f.pipe'], ['databricks.yml', 'f.bundle'], ['divisoes_sp.csv', 'f.csv']];
  function renderDbx() {
    sb.innerHTML = '<h2>' + t('dbx.t') + '</h2><p class="lead">' + t('dbx.d') + '</p>' + dagSVG() +
      '<div class="files"><ul></ul><div class="code"><div class="bar"></div><pre></pre></div></div><p class="howto">' + t('dbx.howto') + '</p>';
    var ul = sb.querySelector('.files ul'), pre = sb.querySelector('pre'), bar = sb.querySelector('.code .bar');
    var zip = document.createElement('li'); zip.innerHTML = '<a class="chip" download href="' + CFG.codeUrl + 'predicao-neonatal-databricks.zip">⬇ ' + t('dbx.zip') + '</a>'; ul.appendChild(zip);
    FILES.forEach(function (f, i) {
      var li = document.createElement('li'), b = document.createElement('button'); b.type = 'button';
      b.innerHTML = '<b>' + f[0] + '</b><small>' + t(f[1]) + '</small>'; b.onclick = function () { show(f[0], b); };
      li.appendChild(b); ul.appendChild(li); if (!i) show(f[0], b);
    });
    function show(name, btn) {
      ul.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', x === btn); });
      bar.innerHTML = '<button type="button" class="chip" data-copy>' + t('dbx.copy') + '</button><a class="chip" download href="' + CFG.codeUrl + name + '">⬇ ' + t('dbx.dl') + ' ' + name + '</a>';
      pre.textContent = '…';
      fetch(CFG.codeUrl + name).then(function (r) { return r.text(); }).then(function (txt) {
        pre.innerHTML = highlight(txt, name);
        bar.querySelector('[data-copy]').onclick = function (e) { navigator.clipboard.writeText(txt).then(function () { e.target.textContent = t('dbx.copied'); }); };
      });
    }
  }
  function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function highlight(txt, name) {
    var h = esc(txt);
    if (/\.py$/.test(name)) {
      return h.replace(/(#[^\n]*)|("[^"\n]*"|'[^'\n]*')|\b(def|return|import|from|for|in|if|else|elif|with|as|not|and|or|None|True|False|lambda|class|try|except)\b/g,
        function (m, c, str, kw) { return c ? '<span class="c">' + c + '</span>' : str ? '<span class="s">' + str + '</span>' : '<span class="k">' + kw + '</span>'; });
    }
    if (/\.json$/.test(name)) return h.replace(/("[^"\n]*")(\s*:)?/g, function (m, k, colon) { return colon ? '<span class="k">' + k + '</span>' + colon : '<span class="s">' + k + '</span>'; });
    if (/\.yml$/.test(name)) return h.replace(/^(\s*#[^\n]*)|^(\s*-?\s*)([\w.]+)(:)/gm, function (m, c, ind, k, colon) { return c ? '<span class="c">' + c + '</span>' : ind + '<span class="k">' + k + '</span>' + colon; });
    return h;
  }
  function dagSVG() {
    var n = [['k.ingest', 'k.ingest.d'], ['k.pipe', 'k.pipe.d'], ['k.train', 'k.train.d'], ['k.score', 'k.score.d']];
    var w = 1000, bw = 210, gap = (w - n.length * bw) / (n.length - 1);
    var s = '<svg class="dag" viewBox="0 0 ' + w + ' 110">';
    n.forEach(function (x, i) {
      var X = i * (bw + gap);
      if (i) s += '<path class="edge" d="M' + (X - gap + 4) + ' 55 C' + (X - gap / 2) + ' 55 ' + (X - gap / 2) + ' 55 ' + (X - 6) + ' 55"/>';
      s += '<g class="node"><rect x="' + X + '" y="18" width="' + bw + '" height="74" rx="16"/><text x="' + (X + 16) + '" y="48">' + (i + 1) + ' · ' + t(x[0]) + '</text><text class="s" x="' + (X + 16) + '" y="70">' + t(x[1]) + '</text></g>';
    });
    return s + '</svg>';
  }

  var AUTHORS = [
    ['Mariane Furtado', 'a'], ['Marcela Quaresma Soares', 'a'], ['Helena Silveira Schuch', 'a'], ['Hellen Geremias dos Santos', 'b'],
    ['André Filipe de Moraes Batista', 'c'], ['Carmen Simone Grilo Diniz', 'd'], ['Alexandre Dias Porto Chiavegatto Filho', 'a']];
  var AFF = {
    a: 'Department of Epidemiology, School of Public Health, University of São Paulo (USP)',
    b: 'Carlos Chagas Institute, Oswaldo Cruz Foundation (Fiocruz), Curitiba',
    c: 'INSPER, São Paulo',
    d: 'Department of Health, Life Cycles and Society, School of Public Health, USP'
  };
  function renderPaper() {
    var meta = D.met.meta, co = meta.cohorts, cb = D.met.models.catboost.local;
    var link = meta.linkage, byName = {}; link.forEach(function (r) { byName[r.pass] = r.links; });
    var tot = byName['SP-resident neonatal deaths in SIM'], linked = byName['linked SP-resident deaths'];
    var vars = { years: '2022–' + meta.test_year, train: co.train_years.join('–'), val: co.val_year, test: meta.test_year,
      rate: fmt(100 * linked / tot, 1) + '%', evals: co.evals, folds: co.folds };
    var cite = 'Furtado M, Soares MQ, Schuch HS, dos Santos HG, Batista AFM, Diniz CSG, Chiavegatto Filho ADP. Geographic transportability of machine learning models for neonatal mortality prediction across Brazilian municipalities. Annals of Epidemiology. 2027;125:110322. doi:10.1016/j.annepidem.2026.110322';
    var li = function (k) { return '<ul>' + t(k, vars).split('|').map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>'; };
    var rows = [['AUROC', 0.966, cb.auroc], ['AUPRC', 0.596, cb.auprc], [t('sens') + ' · ' + t('op.max_sens_spec'), 0.908, cb.points.max_sens_spec.sensitivity],
      [t('sens') + ' · ' + t('op.fixed_sens_0.80'), 0.833, cb.points['fixed_sens_0.80'].sensitivity], [t('calslope'), 1.022, cb.cal_slope],
      [t('brier'), 0.423, cb.scaled_brier], ['AUROC · ' + t('scope.external'), 0.937, D.met.models.catboost.external.auroc]];
    sb.innerHTML = '<h2>' + t('paper.t') + '</h2><p class="lead">' + t('paper.lead') + '</p>' +
      '<div class="paper"><div><div class="ref"><b>Geographic transportability of machine learning models for neonatal mortality prediction across Brazilian municipalities</b><br>' +
      '<i>Annals of Epidemiology</i> 125 (2027) 110322 · <a href="https://doi.org/10.1016/j.annepidem.2026.110322" target="_blank" rel="noopener">doi:10.1016/j.annepidem.2026.110322</a> · CC BY 4.0</div>' +
      '<h3>' + t('paper.authors') + '</h3><div class="authors">' + AUTHORS.map(function (a) {
        var ini = a[0].split(' ').filter(function (w) { return /^[A-Z]/.test(w); }); ini = ini[0][0] + ini[ini.length - 1][0];
        return '<div class="au"><i>' + ini + '</i><div>' + a[0] + ', PhD<small>' + AFF[a[1]] + '</small></div></div>';
      }).join('') + '</div>' +
      '<p class="note">' + t('paper.code') + ': <a href="https://github.com/labdaps/neonatal_mortality_transportability" target="_blank" rel="noopener">github.com/labdaps/neonatal_mortality_transportability</a></p>' +
      '<h3>' + t('cite') + '</h3><p class="note" style="font-size:.78rem;line-height:1.45">' + cite + '</p></div>' +
      '<div><h3>' + t('paper.same') + '</h3>' + li('paper.same.l') + '<h3>' + t('paper.diff') + '</h3>' + li('paper.diff.l') +
      '<h3>' + t('paper.cmp') + '</h3><table><tr><th></th><th>' + t('paper.col.paper') + '</th><th>' + t('paper.col.ours', { y: meta.test_year }) + '</th></tr>' +
      rows.map(function (r) { return '<tr><td>' + r[0] + '</td><td>' + fmt(r[1], 3) + '</td><td>' + fmt(r[2], 3) + '</td></tr>'; }).join('') + '</table>' +
      '<p class="warn" style="margin-top:14px">' + t('paper.warn') + '</p>' +
      '<p class="note">' + t('paper.data', { files: 'SINASC_2022–2025, Mortalidade_Geral_2022–2023, DO24OPEN, DO25OPEN' }) + '</p></div></div>';
  }

  // ---------------------------------------------------------------- boot
  applyTexts();
  load().then(function () { initMap(); initControls(); drawMap(true); renderPanel(); })
    .catch(function (e) { console.error(e); document.getElementById('panelBody').innerHTML = '<p class="muted">' + t('load.err') + '</p>'; });
})();
