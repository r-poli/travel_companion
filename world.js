/* Travel Companion: the world's country shapes, decoded once from data/world.js (window.TC_WORLD, TopoJSON).
   Used by Flights (countries visited on a map) and by Explore's "My list". Explore's month map has its own copy
   of the decoder in map.js, from before this file existed.

   TCWorld.shapes()        [{ name, code, polygons }]   polygons: [ [ring, ...], ... ], a ring is [[lon, lat], ...]
   TCWorld.geojson()       the same as a GeoJSON FeatureCollection (properties: name, code), for Leaflet
   TCWorld.codeOf(name)    the two-letter code flights/countries.js uses for a shape's name, or ''
   TCWorld.NO_CODE         shapes that are knowingly without a country in that list

   Pure: decode() and codeOf() can be tested with Node (tests/web/world.test.js). */
(function (root) {
'use strict';

// Shape names that differ from the names in flights/countries.js, and territories drawn apart from their country.
var ALIAS = {
  'Bosnia and Herz.': 'BA', 'Central African Rep.': 'CF', 'Dem. Rep. Congo': 'CD', 'Dominican Rep.': 'DO', 'Eq. Guinea': 'GQ',
  'Macedonia': 'MK', 'S. Sudan': 'SS', 'Solomon Is.': 'SB', 'Turkey': 'TR', 'United States of America': 'US', 'eSwatini': 'SZ',
  'Greenland': 'DK', 'Puerto Rico': 'US', 'Falkland Is.': 'GB', 'New Caledonia': 'FR', 'Fr. S. Antarctic Lands': 'FR',
  'N. Cyprus': 'CY', 'Somaliland': 'SO'
};
// Drawn, but not a country of the list (193 UN members, Vatican City, Palestine): never ticked from the map.
var NO_CODE = ['Antarctica', 'Kosovo', 'Taiwan', 'W. Sahara'];

function decode(topo) {
  var sc = topo.transform.scale, tr = topo.transform.translate, arcs = topo.arcs;
  function arc(idx) {
    var rev = idx < 0, a = arcs[rev ? ~idx : idx], x = 0, y = 0, out = [];
    for (var k = 0; k < a.length; k++) { x += a[k][0]; y += a[k][1]; out.push([x * sc[0] + tr[0], y * sc[1] + tr[1]]); }
    if (rev) out.reverse();
    return out;
  }
  // A ring that crosses the 180th meridian (Russia, Fiji) jumps from about 179 to about -180 in the data. Its longitudes are
  // made continuous here (they may pass 180), or the shape would be drawn as a band across the whole map.
  function ring(ids) {
    var out = []; ids.forEach(function (id, n) { var c = arc(id); if (n) c.shift(); out = out.concat(c); });
    for (var i = 1, off = 0; i < out.length; i++) {
      var d = out[i][0] + off - out[i - 1][0];
      if (d > 180) off -= 360; else if (d < -180) off += 360;
      out[i] = [out[i][0] + off, out[i][1]];
    }
    return out;
  }
  function poly(rings) { return rings.map(ring); }
  return topo.objects.countries.geometries.map(function (g) {
    var name = (g.properties && g.properties.name) || '';
    return { name: name, polygons: g.type === 'Polygon' ? [poly(g.arcs)] : g.type === 'MultiPolygon' ? g.arcs.map(poly) : [] };
  });
}

var byName = null, cache = null;
function codeOf(name, list) {
  if (ALIAS[name]) return ALIAS[name];
  if (NO_CODE.indexOf(name) >= 0) return '';
  if (list) { for (var i = 0; i < list.length; i++) if (list[i].name === name) return list[i].code; return ''; }
  if (!byName) {
    byName = {};
    String(root.COUNTRIES || '').split('\n').forEach(function (l) { var p = l.split('|'); if (p.length === 3 && /^[A-Z]{2}$/.test(p[0])) byName[p[1]] = p[0]; });
  }
  return byName[name] || '';
}
function shapes() {
  if (!cache) cache = root.TC_WORLD ? decode(root.TC_WORLD).map(function (s) { s.code = codeOf(s.name); return s; }) : [];
  return cache;
}
function geojson() {
  return { type: 'FeatureCollection', features: shapes().map(function (s) {
    return { type: 'Feature', properties: { name: s.name, code: s.code }, geometry: { type: 'MultiPolygon', coordinates: s.polygons } };
  }) };
}

var api = { decode: decode, codeOf: codeOf, shapes: shapes, geojson: geojson, ALIAS: ALIAS, NO_CODE: NO_CODE };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.TCWorld = api;
})(typeof self !== 'undefined' ? self : this);
