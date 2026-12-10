/* D3 charts for the side panel. Each function draws into a container element and returns nothing. */
(function (root) {
  'use strict';
  var PAL = ['#FFC6C4', '#F4A3A8', '#E38191', '#CC607D', '#AD466C', '#8B3058', '#672044'];
  var MC = { catboost: '#FFC6C4', xgboost: '#E38191', lightgbm: '#C2507A', logistic_regression: '#f6e7c8' };
  var MD = { catboost: null, xgboost: '6 3', lightgbm: '2 3', logistic_regression: '10 3 2 3' };
  var ORDER = ['catboost', 'xgboost', 'lightgbm', 'logistic_regression'];
  var LBL = { catboost: 'CatBoost', xgboost: 'XGBoost', lightgbm: 'LightGBM', logistic_regression: 'Logistic' };
  var uid = 0;

  function svg(el, w, h) {
    var s = d3.select(el).html('').append('svg').attr('viewBox', '0 0 ' + w + ' ' + h).attr('preserveAspectRatio', 'xMidYMid meet');
    return s;
  }
  function grad(s, id, stops, x2, y2) {
    var g = s.append('defs').append('linearGradient').attr('id', id).attr('x1', 0).attr('y1', 0).attr('x2', x2 == null ? 1 : x2).attr('y2', y2 || 0);
    stops.forEach(function (c, i) { g.append('stop').attr('offset', (i / (stops.length - 1)) * 100 + '%').attr('stop-color', c); });
    return 'url(#' + id + ')';
  }
  function glow(s, id) {
    var f = s.select('defs').empty() ? s.append('defs') : s.select('defs');
    var fl = f.append('filter').attr('id', id).attr('x', '-50%').attr('y', '-50%').attr('width', '200%').attr('height', '200%');
    fl.append('feGaussianBlur').attr('stdDeviation', 3).attr('result', 'b');
    var m = fl.append('feMerge'); m.append('feMergeNode').attr('in', 'b'); m.append('feMergeNode').attr('in', 'SourceGraphic');
    return 'url(#' + id + ')';
  }
  function fmt(v, d) { return v == null || isNaN(v) ? '–' : (+v).toLocaleString(root.NNI.locale, { minimumFractionDigits: d, maximumFractionDigits: d }); }
  function legendModels(el, active) {
    var box = d3.select(el).append('div').attr('class', 'legend-inline');
    ORDER.forEach(function (m) {
      box.append('span').style('opacity', !active || active === m ? 1 : .55).html('<i style="background:' + MC[m] + '"></i>' + LBL[m]);
    });
  }

  /* three radial gauges in one row: value 0..1 */
  function gauges(el, items) {
    var w = 400, h = 150, s = svg(el, w, h), gid = 'gg' + (++uid);
    var fill = grad(s, gid, [PAL[0], PAL[2], PAL[4]], 1, 1), gl = glow(s, 'gl' + uid);
    var arc = d3.arc().innerRadius(40).outerRadius(52).cornerRadius(6);
    items.forEach(function (it, i) {
      var g = s.append('g').attr('transform', 'translate(' + (68 + i * 132) + ',72)');
      var a0 = -Math.PI * .75, a1 = Math.PI * .75, lo = it.min == null ? 0 : it.min;
      var k = Math.max(0, Math.min(1, (it.value - lo) / (1 - lo)));
      g.append('path').attr('d', arc({ startAngle: a0, endAngle: a1 })).attr('fill', 'rgba(255,198,196,.1)');
      var p = g.append('path').attr('fill', fill).attr('filter', gl);
      p.transition().duration(1100).ease(d3.easeCubicOut).attrTween('d', function () {
        var ip = d3.interpolate(a0, a0 + (a1 - a0) * k);
        return function (t) { return arc({ startAngle: a0, endAngle: ip(t) }); };
      });
      // ticks
      d3.range(0, 11).forEach(function (j) {
        var a = a0 + (a1 - a0) * j / 10 - Math.PI / 2;
        g.append('line').attr('x1', Math.cos(a) * 56).attr('y1', Math.sin(a) * 56).attr('x2', Math.cos(a) * (j % 5 ? 59 : 62)).attr('y2', Math.sin(a) * (j % 5 ? 59 : 62))
          .attr('stroke', 'rgba(255,198,196,.35)').attr('stroke-width', 1);
      });
      var txt = g.append('text').attr('text-anchor', 'middle').attr('y', 6).attr('fill', '#fff').attr('font-size', 21).attr('font-weight', 800);
      txt.transition().duration(1100).tween('text', function () { var ip = d3.interpolate(lo, it.value); return function (t) { txt.text(fmt(ip(t), 3)); }; });
      g.append('text').attr('text-anchor', 'middle').attr('y', 24).attr('fill', '#e9cdd3').attr('font-size', 11).attr('font-weight', 600).text(it.label);
      if (it.sub) g.append('text').attr('text-anchor', 'middle').attr('y', 62).attr('fill', '#bf98a3').attr('font-size', 9.5).text(it.sub);
    });
  }

  /* radar: axes [{key,label,get(m),invert}], models {name: metrics} */
  function radar(el, axes, models, active) {
    var w = 400, h = 300, s = svg(el, w, h), cx = 200, cy = 152, R = 108;
    var g = s.append('g').attr('transform', 'translate(' + cx + ',' + cy + ')');
    var n = axes.length, ang = function (i) { return i / n * Math.PI * 2 - Math.PI / 2; };
    var norm = axes.map(function (a) {
      var vals = ORDER.map(function (m) { return a.get(models[m]); });
      var lo = d3.min(vals), hi = d3.max(vals), pad = (hi - lo) * .25 || .01;
      return function (v) { var k = (v - (lo - pad)) / ((hi - lo) + pad || 1); return a.invert ? 1 - k + .2 : k; };
    });
    [.25, .5, .75, 1].forEach(function (r) {
      g.append('polygon').attr('points', d3.range(n).map(function (i) { return [Math.cos(ang(i)) * R * r, Math.sin(ang(i)) * R * r].join(','); }).join(' '))
        .attr('fill', r === 1 ? 'rgba(255,198,196,.04)' : 'none').attr('stroke', 'rgba(255,198,196,.15)');
    });
    axes.forEach(function (a, i) {
      g.append('line').attr('x2', Math.cos(ang(i)) * R).attr('y2', Math.sin(ang(i)) * R).attr('stroke', 'rgba(255,198,196,.15)');
      var lx = Math.cos(ang(i)) * (R + 22), ly = Math.sin(ang(i)) * (R + 16);
      g.append('text').attr('x', lx).attr('y', ly + 3).attr('text-anchor', Math.abs(lx) < 10 ? 'middle' : lx > 0 ? 'start' : 'end')
        .attr('fill', '#e9cdd3').attr('font-size', 10.5).text(a.label);
    });
    var line = d3.lineRadial().curve(d3.curveCardinalClosed.tension(.35)).angle(function (d, i) { return i / n * Math.PI * 2; }).radius(function (d) { return d * R; });
    ORDER.slice().sort(function (a) { return a === active ? 1 : -1; }).forEach(function (m) {
      var pts = axes.map(function (a, i) { return Math.max(.05, Math.min(1.1, norm[i](a.get(models[m])))); });
      var on = !active || m === active;
      var p = g.append('path').attr('d', line(pts.map(function () { return 0.02; })))
        .attr('fill', MC[m]).attr('fill-opacity', on ? .18 : .03).attr('stroke', MC[m]).attr('stroke-width', on ? 2.2 : 1.2)
        .attr('stroke-dasharray', MD[m]).attr('stroke-opacity', on ? 1 : .5);
      p.transition().duration(900).ease(d3.easeBackOut.overshoot(1.1)).attr('d', line(pts));
      if (on) pts.forEach(function (v, i) {
        g.append('circle').attr('r', 3).attr('fill', MC[m]).attr('cx', 0).attr('cy', 0)
          .transition().duration(900).attr('cx', Math.cos(ang(i)) * v * R).attr('cy', Math.sin(ang(i)) * v * R);
      });
    });
    legendModels(el, active);
  }

  /* waffle of 1000 newborns: counts {tp,fn,fp,tn}; deaths scaled up by `boost` */
  function waffle(el, c, labels, boost) {
    var n = c.tp + c.fn + c.fp + c.tn, k = 1000 / n;
    var tp = Math.round(c.tp * k * boost), fn = Math.round(c.fn * k * boost);
    var fp = Math.round(c.fp * k), tn = Math.max(0, 1000 - tp - fn - fp);
    var cells = [].concat(d3.range(tp).map(function () { return 'tp'; }), d3.range(fn).map(function () { return 'fn'; }),
      d3.range(fp).map(function () { return 'fp'; }), d3.range(tn).map(function () { return 'tn'; })).slice(0, 1000);
    var col = { tp: PAL[0], fn: '#ff5d73', fp: PAL[4], tn: 'rgba(255,198,196,.13)' };
    var cols = 50, sz = 8, w = cols * sz, h = 20 * sz, s = svg(el, w, h + 4);
    s.selectAll('rect').data(cells).enter().append('rect')
      .attr('x', function (d, i) { return (i % cols) * sz + 1; }).attr('y', function (d, i) { return Math.floor(i / cols) * sz + 1; })
      .attr('width', sz - 2).attr('height', sz - 2).attr('rx', 2).attr('fill', 'rgba(255,198,196,.06)')
      .transition().delay(function (d, i) { return i * 0.9; }).duration(300).attr('fill', function (d) { return col[d]; });
    var box = d3.select(el).append('div').attr('class', 'legend-inline');
    ['tp', 'fn', 'fp', 'tn'].forEach(function (key) { box.append('span').html('<i style="background:' + col[key] + '"></i>' + labels[key]); });
  }

  /* ROC and PR side by side */
  function curves(el, models, scope, active, labels) {
    var w = 400, h = 210, s = svg(el, w, h), m = { l: 30, r: 8, t: 8, b: 30 }, pw = (w - m.l - m.r - 26) / 2, ph = h - m.t - m.b;
    [['roc', 0], ['pr', 1]].forEach(function (pair) {
      var kind = pair[0], gx = m.l + pair[1] * (pw + 26);
      var g = s.append('g').attr('transform', 'translate(' + gx + ',' + m.t + ')');
      var x = d3.scaleLinear().range([0, pw]), y = d3.scaleLinear().range([ph, 0]);
      g.append('g').attr('class', 'axis').attr('transform', 'translate(0,' + ph + ')').call(d3.axisBottom(x).ticks(4).tickSize(-ph)).call(function (a) { a.selectAll('line').attr('stroke', 'rgba(255,198,196,.07)'); });
      g.append('g').attr('class', 'axis').call(d3.axisLeft(y).ticks(4).tickSize(-pw)).call(function (a) { a.selectAll('line').attr('stroke', 'rgba(255,198,196,.07)'); });
      g.append('text').attr('x', pw / 2).attr('y', ph + 26).attr('text-anchor', 'middle').attr('fill', '#bf98a3').attr('font-size', 9.5).text(kind === 'roc' ? labels.fpr : labels.recall);
      g.append('text').attr('transform', 'rotate(-90)').attr('x', -ph / 2).attr('y', -22).attr('text-anchor', 'middle').attr('fill', '#bf98a3').attr('font-size', 9.5).text(kind === 'roc' ? labels.recall : labels.precision);
      if (kind === 'roc') g.append('line').attr('x2', pw).attr('y1', ph).attr('stroke', 'rgba(255,255,255,.2)').attr('stroke-dasharray', '3 3');
      else { var prev = models.catboost[scope].prevalence; g.append('line').attr('x2', pw).attr('y1', y(prev)).attr('y2', y(prev)).attr('stroke', 'rgba(255,255,255,.35)').attr('stroke-dasharray', '2 3'); }
      var ln = d3.line().x(function (d) { return x(d[0]); }).y(function (d) { return y(d[1]); }).curve(d3.curveMonotoneX);
      ORDER.forEach(function (mm) {
        var pts = models[mm][scope][kind].filter(function (d) { return d[0] != null && d[1] != null; });
        var on = !active || mm === active;
        var p = g.append('path').attr('d', ln(pts)).attr('fill', 'none').attr('stroke', MC[mm]).attr('stroke-width', on ? 2.2 : 1.1)
          .attr('stroke-opacity', on ? 1 : .45).attr('stroke-dasharray', MD[mm]);
        if (!MD[mm]) { var L = p.node().getTotalLength(); p.attr('stroke-dasharray', L + ' ' + L).attr('stroke-dashoffset', L).transition().duration(1200).attr('stroke-dashoffset', 0); }
      });
    });
    legendModels(el, active);
  }

  /* SHAP: bar = max across models, dots per model */
  function shapDots(el, models, labels, active) {
    var feats = Object.keys(models.catboost.shap || {});
    if (!feats.length) { d3.select(el).html(''); return; }
    feats.sort(function (a, b) { return d3.max(ORDER, function (m) { return models[m].shap[b]; }) - d3.max(ORDER, function (m) { return models[m].shap[a]; }); });
    var w = 400, rh = 24, h = feats.length * rh + 24, s = svg(el, w, h), lx = 130;
    var x = d3.scaleLinear().domain([0, d3.max(feats, function (f) { return d3.max(ORDER, function (m) { return models[m].shap[f]; }); }) * 1.08]).range([lx, w - 10]);
    var fill = grad(s, 'sh' + (++uid), [PAL[6], PAL[3], PAL[0]]);
    feats.forEach(function (f, i) {
      var y = i * rh + 12, mx = d3.max(ORDER, function (m) { return models[m].shap[f]; });
      s.append('text').attr('x', lx - 8).attr('y', y + 4).attr('text-anchor', 'end').attr('fill', '#e9cdd3').attr('font-size', 10.5).text(labels[f] || f);
      s.append('rect').attr('x', lx).attr('y', y - 5).attr('height', 10).attr('rx', 5).attr('width', 0).attr('fill', fill).attr('opacity', .55)
        .transition().duration(800).delay(i * 60).attr('width', x(mx) - lx);
      ORDER.forEach(function (m) {
        var on = !active || m === active;
        s.append('circle').attr('cy', y).attr('cx', lx).attr('r', on ? 5 : 3.5).attr('fill', MC[m]).attr('stroke', '#170810').attr('stroke-width', 1.2).attr('opacity', on ? 1 : .6)
          .transition().duration(900).delay(i * 60).attr('cx', x(models[m].shap[f]));
      });
    });
    s.append('g').attr('class', 'axis').attr('transform', 'translate(0,' + (h - 10) + ')').call(d3.axisBottom(x).ticks(5, '.0%').tickSize(3));
    legendModels(el, active);
  }

  /* calibration (log-log) + decision curve */
  function calibration(el, models, scope, active, labels) {
    var w = 400, h = 200, s = svg(el, w, h), m = { l: 34, t: 8, b: 28 }, pw = 160, ph = h - m.t - m.b;
    var g = s.append('g').attr('transform', 'translate(' + m.l + ',' + m.t + ')');
    var all = []; ORDER.forEach(function (mm) { models[mm][scope].calibration.forEach(function (d) { all.push(d[0], d[1]); }); });
    var lo = Math.max(1e-5, d3.min(all.filter(function (v) { return v > 0; })) * .7), hi = Math.min(1, d3.max(all) * 1.3);
    var x = d3.scaleLog().domain([lo, hi]).range([0, pw]).clamp(true), y = d3.scaleLog().domain([lo, hi]).range([ph, 0]).clamp(true);
    g.append('g').attr('class', 'axis').attr('transform', 'translate(0,' + ph + ')').call(d3.axisBottom(x).ticks(3, '.1~%'));
    g.append('g').attr('class', 'axis').call(d3.axisLeft(y).ticks(3, '.1~%'));
    g.append('line').attr('x1', 0).attr('y1', ph).attr('x2', pw).attr('y2', 0).attr('stroke', 'rgba(255,255,255,.3)').attr('stroke-dasharray', '3 3');
    ORDER.forEach(function (mm) {
      var on = !active || mm === active, pts = models[mm][scope].calibration.filter(function (d) { return d[1] > 0; });
      g.append('path').attr('d', d3.line().x(function (d) { return x(d[0]); }).y(function (d) { return y(d[1]); })(pts)).attr('fill', 'none')
        .attr('stroke', MC[mm]).attr('stroke-opacity', on ? .9 : .35).attr('stroke-width', on ? 1.8 : 1).attr('stroke-dasharray', MD[mm]);
      if (on) g.selectAll(null).data(pts).enter().append('circle').attr('cx', function (d) { return x(d[0]); }).attr('cy', function (d) { return y(d[1]); }).attr('r', 2.6).attr('fill', MC[mm]);
    });
    // decision curve
    var g2 = s.append('g').attr('transform', 'translate(' + (m.l + pw + 40) + ',' + m.t + ')'), pw2 = w - (m.l + pw + 40) - 6;
    var dca = models.catboost[scope].dca;
    var x2 = d3.scaleLinear().domain([0, .03]).range([0, pw2]);
    var ymax = d3.max(ORDER, function (mm) { return d3.max(models[mm][scope].dca, function (d) { return d[1]; }); });
    var y2 = d3.scaleLinear().domain([-ymax * .2, ymax * 1.1]).range([ph, 0]);
    g2.append('g').attr('class', 'axis').attr('transform', 'translate(0,' + ph + ')').call(d3.axisBottom(x2).ticks(3, '.0%'));
    g2.append('g').attr('class', 'axis').call(d3.axisLeft(y2).ticks(4, '.1~%'));
    g2.append('line').attr('x2', pw2).attr('y1', y2(0)).attr('y2', y2(0)).attr('stroke', 'rgba(255,255,255,.3)');
    g2.append('path').attr('d', d3.line().x(function (d) { return x2(d[0]); }).y(function (d) { return y2(Math.max(-ymax * .2, d[2])); })(dca)).attr('fill', 'none').attr('stroke', '#9d7584').attr('stroke-dasharray', '2 3');
    g2.append('text').attr('x', 4).attr('y', y2(dca[0][2]) - 4).attr('fill', '#9d7584').attr('font-size', 9).text(labels.treatall);
    ORDER.forEach(function (mm) {
      var on = !active || mm === active;
      g2.append('path').attr('d', d3.line().x(function (d) { return x2(d[0]); }).y(function (d) { return y2(d[1]); }).curve(d3.curveMonotoneX)(models[mm][scope].dca))
        .attr('fill', 'none').attr('stroke', MC[mm]).attr('stroke-width', on ? 2 : 1).attr('stroke-opacity', on ? 1 : .45).attr('stroke-dasharray', MD[mm]);
    });
    g2.append('text').attr('transform', 'rotate(-90)').attr('x', -ph / 2).attr('y', -30).attr('text-anchor', 'middle').attr('fill', '#bf98a3').attr('font-size', 9).text(labels.netbenefit);
    legendModels(el, active);
  }

  /* beeswarm of per-municipality AUROC */
  function swarm(el, aucs, births, names, selected, onPick) {
    var data = Object.keys(aucs).map(function (c) { return { c: c, v: aucs[c], b: births[c] || 0 }; });
    var w = 400, h = 150, s = svg(el, w, h), m = { l: 10, r: 10 };
    var x = d3.scaleLinear().domain([Math.max(.4, d3.min(data, function (d) { return d.v; }) - .02), 1.005]).range([m.l, w - m.r]);
    var r = d3.scaleSqrt().domain([0, d3.max(data, function (d) { return d.b; })]).range([2, 11]);
    var col = d3.scaleQuantize().domain(x.domain()).range(PAL.slice().reverse());
    data.forEach(function (d) { d.x = x(d.v); d.y = h / 2 - 10; });
    var sim = d3.forceSimulation(data).force('x', d3.forceX(function (d) { return x(d.v); }).strength(1)).force('y', d3.forceY(h / 2 - 10).strength(.06))
      .force('c', d3.forceCollide(function (d) { return r(d.b) + .6; })).stop();
    for (var i = 0; i < 140; i++) sim.tick();
    s.append('g').attr('class', 'axis').attr('transform', 'translate(0,' + (h - 18) + ')').call(d3.axisBottom(x).ticks(6).tickSize(3));
    var med = d3.median(data, function (d) { return d.v; });
    s.append('line').attr('x1', x(med)).attr('x2', x(med)).attr('y1', 4).attr('y2', h - 18).attr('stroke', '#fff').attr('stroke-dasharray', '3 3').attr('opacity', .5);
    s.selectAll('circle').data(data).enter().append('circle')
      .attr('cx', function (d) { return d.x; }).attr('cy', function (d) { return Math.max(4, Math.min(h - 26, d.y)); }).attr('r', 0)
      .attr('fill', function (d) { return col(d.v); }).attr('stroke', function (d) { return selected && selected.indexOf(d.c) >= 0 ? '#fff' : 'rgba(23,8,16,.6)'; })
      .attr('stroke-width', function (d) { return selected && selected.indexOf(d.c) >= 0 ? 2 : .6; })
      .style('cursor', 'pointer')
      .on('mousemove', function (ev, d) { root.NNTip(ev, '<b>' + (names[d.c] ? names[d.c][0] : d.c) + '</b><div class="r"><span>AUROC</span><span>' + fmt(d.v, 3) + '</span></div>'); })
      .on('mouseleave', function () { root.NNTip(null); })
      .on('click', function (ev, d) { if (onPick) onPick(d.c); })
      .transition().duration(700).delay(function (d, i) { return i * 2; }).attr('r', function (d) { return r(d.b); });
  }

  /* dumbbell fairness chart: rows [{label, gl, rl, g, r}] */
  function dumbbell(el, rows) {
    var w = 400, rh = 46, h = rows.length * rh + 22, s = svg(el, w, h), lx = 118;
    var vals = []; rows.forEach(function (d) { vals.push(d.g, d.r); });
    var x = d3.scaleLinear().domain([Math.max(0, d3.min(vals) - .08), Math.min(1, d3.max(vals) + .05)]).range([lx, w - 14]);
    rows.forEach(function (d, i) {
      var y = i * rh + 20;
      s.append('text').attr('x', 0).attr('y', y + 4).attr('fill', '#e9cdd3').attr('font-size', 10.5).attr('font-weight', 600).text(d.label);
      s.append('line').attr('x1', x(d.r)).attr('x2', x(d.r)).attr('y1', y).attr('y2', y).attr('stroke', grad(s, 'db' + (++uid), [PAL[0], PAL[4]])).attr('stroke-width', 6).attr('stroke-linecap', 'round')
        .transition().duration(800).attr('x1', x(Math.min(d.g, d.r))).attr('x2', x(Math.max(d.g, d.r)));
      [['r', PAL[0], d.rl], ['g', PAL[4], d.gl]].forEach(function (p, j) {
        var v = d[p[0]];
        s.append('circle').attr('cx', x(v)).attr('cy', y).attr('r', 7).attr('fill', p[1]).attr('stroke', '#170810').attr('stroke-width', 1.5)
          .on('mousemove', function (ev) { root.NNTip(ev, '<b>' + p[2] + '</b><div class="r"><span>' + root.NNI.t('sens') + '</span><span>' + fmt(v, 3) + '</span></div>'); })
          .on('mouseleave', function () { root.NNTip(null); });
        s.append('text').attr('x', x(v)).attr('y', y + (j ? 20 : -11)).attr('text-anchor', 'middle').attr('fill', j ? PAL[2] : PAL[0]).attr('font-size', 9).text(fmt(v, 2));
      });
    });
    s.append('g').attr('class', 'axis').attr('transform', 'translate(0,' + (h - 4) + ')').call(d3.axisBottom(x).ticks(5).tickSize(2));
  }

  /* radial bars for death timing: items [{label, v, n}] */
  function radialBars(el, items) {
    var w = 400, h = 190, s = svg(el, w, h), g = s.append('g').attr('transform', 'translate(110,96)');
    var fill = grad(s, 'rb' + (++uid), [PAL[5], PAL[2], PAL[0]]);
    items.forEach(function (it, i) {
      var r0 = 34 + i * 22, arc = d3.arc().innerRadius(r0).outerRadius(r0 + 15).cornerRadius(8).startAngle(0);
      g.append('path').attr('d', arc({ endAngle: Math.PI * 2 })).attr('fill', 'rgba(255,198,196,.08)');
      g.append('path').attr('fill', fill).transition().duration(1000).delay(i * 150).attrTween('d', function () {
        var ip = d3.interpolate(0, Math.PI * 2 * it.v); return function (t) { return arc({ endAngle: ip(t) }); };
      });
      var ly = 52 + i * 34;
      s.append('rect').attr('x', 236).attr('y', ly - 10).attr('width', 10).attr('height', 10).attr('rx', 3).attr('fill', PAL[2 - i] || PAL[0]);
      s.append('text').attr('x', 252).attr('y', ly).attr('fill', '#fff').attr('font-size', 15).attr('font-weight', 800).text(fmt(it.v * 100, 1) + '%');
      s.append('text').attr('x', 252).attr('y', ly + 13).attr('fill', '#bf98a3').attr('font-size', 9.5).text(it.label + ' · ' + fmt(it.n, 0) + ' ' + root.NNI.t('deaths'));
    });
  }

  /* bullet: observed bar vs predicted tick */
  function bullet(el, obs, exp) {
    var w = 400, h = 40, s = svg(el, w, h), mx = Math.max(obs, exp) * 1.15 || 1, x = d3.scaleLinear().domain([0, mx]).range([0, w - 8]);
    s.append('rect').attr('y', 12).attr('height', 16).attr('rx', 8).attr('width', w - 8).attr('fill', 'rgba(255,198,196,.08)');
    s.append('rect').attr('y', 12).attr('height', 16).attr('rx', 8).attr('width', 0).attr('fill', grad(s, 'bu' + (++uid), [PAL[5], PAL[2]]))
      .transition().duration(800).attr('width', x(obs));
    s.append('line').attr('y1', 6).attr('y2', 34).attr('x1', 0).attr('x2', 0).attr('stroke', '#fff').attr('stroke-width', 3).attr('stroke-linecap', 'round')
      .transition().duration(900).attr('x1', x(exp)).attr('x2', x(exp));
  }

  root.NNCharts = { gauges: gauges, radar: radar, waffle: waffle, curves: curves, shapDots: shapDots, calibration: calibration,
    swarm: swarm, dumbbell: dumbbell, radialBars: radialBars, bullet: bullet, PAL: PAL, MC: MC, ORDER: ORDER, LBL: LBL, fmt: fmt };
})(window);
