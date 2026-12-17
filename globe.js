/* Travel Companion: the globe. Drawn on a canvas from the country shapes the app already ships (TCWorld.shapes()),
   with the orthographic projection and the great-circle arcs of lib.js. No map tiles, no outside service.
   The same drawing makes the profile's globe, the picture of a profile and the picture of a year.

   TCGlobe.draw(ctx, o)      draws once. o: { cx, cy, r, lat0, lon0, visited: { IT: 1 }, arcs: [[[lat, lon], [lat, lon]], ...],
                             next: [[lat, lon], [lat, lon]] (dashed) or null, home: [lat, lon] or null, progress: 0..1 (how much of
                             each arc is drawn; 1 when left out), colors: { sea, line, land, on, arc, dot } }
   TCGlobe.colors(element)   those colours, read from the page's tokens (so light and dark both work)
   TCGlobe.mount(canvas, o)  sizes the canvas to its box, draws, lets a person turn it by dragging or with the arrow keys,
                             and draws the arcs once (not at all with "reduce motion"). Returns { set(o), redraw(), stop() }. */
(function (root) {
'use strict';
var L = root.TCLib, W = root.TCWorld;
var FALLBACK = { sea: '#132540', line: '#22344F', land: '#132540', on: '#F2F5F9', arc: '#E0A233', dot: '#E0A233' };

function colors(el) {
  var c = {}, cs = null;
  try { cs = root.getComputedStyle(el || root.document.documentElement); } catch (e) { }
  var v = function (name, d) { var x = cs ? String(cs.getPropertyValue(name) || '').trim() : ''; return x || d; };
  c.sea = v('--globe', FALLBACK.sea); c.line = v('--globe-line', FALLBACK.line); c.land = c.sea;
  c.on = v('--navy-ink', FALLBACK.on); c.arc = v('--signal', FALLBACK.arc); c.dot = c.arc;
  return c;
}

function ringPath(ctx, ring, o) {
  var pts = L.orthoRing(ring, o.lat0, o.lon0); if (!pts || pts.length < 3) return false;
  ctx.moveTo(o.cx + pts[0][0] * o.r, o.cy - pts[0][1] * o.r);
  for (var i = 1; i < pts.length; i++) ctx.lineTo(o.cx + pts[i][0] * o.r, o.cy - pts[i][1] * o.r);
  ctx.closePath();
  return true;
}
function arcPath(ctx, a, b, o, part) {
  var pts = L.gcArc(a, b, 48), n = Math.max(1, Math.round((pts.length - 1) * part)), pen = false;
  for (var i = 0; i <= n && i < pts.length; i++) {
    var p = L.ortho(pts[i][0], pts[i][1], o.lat0, o.lon0);
    if (!p.front) { pen = false; continue; }
    var x = o.cx + p.x * o.r, y = o.cy - p.y * o.r;
    if (pen) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    pen = true;
  }
}
function dot(ctx, at, o, size) {
  var p = L.ortho(at[0], at[1], o.lat0, o.lon0); if (!p.front) return;
  ctx.beginPath(); ctx.arc(o.cx + p.x * o.r, o.cy - p.y * o.r, size, 0, 2 * Math.PI); ctx.fill();
}

function draw(ctx, o) {
  var c = o.colors || FALLBACK, shapes = W ? W.shapes() : [], visited = o.visited || {}, part = typeof o.progress === 'number' ? Math.max(0, Math.min(1, o.progress)) : 1;
  ctx.save();
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(o.cx, o.cy, o.r, 0, 2 * Math.PI); ctx.fillStyle = c.sea; ctx.fill();
  ctx.save(); ctx.beginPath(); ctx.arc(o.cx, o.cy, o.r, 0, 2 * Math.PI); ctx.clip();
  // the countries not visited: outlines only
  ctx.beginPath();
  shapes.forEach(function (s) { if (visited[s.code]) return; s.polygons.forEach(function (rings) { ringPath(ctx, rings[0], o); }); });
  ctx.fillStyle = c.land; ctx.fill(); ctx.strokeStyle = c.line; ctx.lineWidth = Math.max(1, o.r / 160); ctx.stroke();
  // the countries visited: filled
  ctx.beginPath();
  shapes.forEach(function (s) { if (!visited[s.code]) return; s.polygons.forEach(function (rings) { ringPath(ctx, rings[0], o); }); });
  ctx.fillStyle = c.on; ctx.fill(); ctx.strokeStyle = c.sea; ctx.lineWidth = Math.max(0.5, o.r / 320); ctx.stroke();
  // flights: great circles
  ctx.strokeStyle = c.arc; ctx.lineWidth = Math.max(1.2, o.r / 110);
  ctx.beginPath(); (o.arcs || []).forEach(function (a) { arcPath(ctx, a[0], a[1], o, part); }); ctx.stroke();
  // the next place on the bucket list: dashed
  if (o.next) {
    ctx.setLineDash([Math.max(3, o.r / 40), Math.max(4, o.r / 28)]);
    ctx.beginPath(); arcPath(ctx, o.next[0], o.next[1], o, 1); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = c.dot; dot(ctx, o.next[1], o, Math.max(2.5, o.r / 60));
  }
  if (o.home) { ctx.fillStyle = c.dot; dot(ctx, o.home, o, Math.max(3, o.r / 45)); }
  ctx.restore();
  ctx.beginPath(); ctx.arc(o.cx, o.cy, o.r, 0, 2 * Math.PI); ctx.strokeStyle = c.line; ctx.lineWidth = Math.max(1, o.r / 120); ctx.stroke();
  ctx.restore();
}

function still() { try { return root.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } }

function mount(canvas, opts) {
  var o = {}, raf = 0, drag = null, alive = true;
  function set(n) {
    for (var k in n) o[k] = n[k];
    if (typeof o.lat0 !== 'number') o.lat0 = o.home ? Math.max(-60, Math.min(60, o.home[0])) : 20;
    if (typeof o.lon0 !== 'number') o.lon0 = o.home ? o.home[1] : 0;
    if (!o.colors) o.colors = colors(canvas);
  }
  function redraw() {
    if (!alive) return;
    var box = canvas.getBoundingClientRect(), dpr = Math.min(3, root.devicePixelRatio || 1), w = Math.max(40, Math.round(box.width)), h = Math.max(40, Math.round(box.height || box.width));
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
    var ctx = canvas.getContext('2d'); if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    o.cx = w / 2; o.cy = h / 2; o.r = Math.min(w, h) / 2 - 2;
    draw(ctx, o);
  }
  function play() {
    if (still() || !(o.arcs || []).length || !root.requestAnimationFrame) { o.progress = 1; redraw(); return; }
    var t0 = null;
    var step = function (t) { if (!alive) return; if (t0 === null) t0 = t; o.progress = Math.min(1, (t - t0) / 900); redraw(); if (o.progress < 1) raf = root.requestAnimationFrame(step); };
    o.progress = 0; redraw(); raf = root.requestAnimationFrame(step);
  }
  function turn(dLon, dLat) { o.lon0 = ((o.lon0 + dLon + 540) % 360) - 180; o.lat0 = Math.max(-80, Math.min(80, o.lat0 + dLat)); o.progress = 1; redraw(); }
  canvas.addEventListener('pointerdown', function (e) { drag = { x: e.clientX, y: e.clientY }; try { canvas.setPointerCapture(e.pointerId); } catch (x) { } });
  canvas.addEventListener('pointermove', function (e) {
    if (!drag) return;
    var k = 57.3 / Math.max(40, o.r || 100); turn(-(e.clientX - drag.x) * k, (e.clientY - drag.y) * k); drag = { x: e.clientX, y: e.clientY };
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (n) { canvas.addEventListener(n, function () { drag = null; }); });
  canvas.addEventListener('keydown', function (e) {
    var d = { ArrowLeft: [-15, 0], ArrowRight: [15, 0], ArrowUp: [0, 10], ArrowDown: [0, -10] }[e.key];
    if (d) { e.preventDefault(); turn(d[0], d[1]); }
  });
  var onSize = function () { redraw(); };
  root.addEventListener('resize', onSize);
  set(opts || {}); play();
  return { set: function (n) { set(n || {}); o.progress = 1; redraw(); }, redraw: redraw, state: function () { return { lat0: o.lat0, lon0: o.lon0 }; },
    stop: function () { alive = false; if (raf && root.cancelAnimationFrame) root.cancelAnimationFrame(raf); root.removeEventListener('resize', onSize); } };
}

root.TCGlobe = { draw: draw, mount: mount, colors: colors };
})(typeof self !== 'undefined' ? self : this);
