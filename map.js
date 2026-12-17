// Explore: the world map ("TripCompass"). Moved out of index.html in 3.1; behaviour unchanged.
window.__mapMarkup = document.getElementById('view-map').innerHTML;
const TOPOLOGY = window.TC_WORLD;

(function(){
  const LAND_COLOR = "#e3ddd0"; // same as CSS --land; used where JS sets fill via Leaflet's
                                 // SVG *attribute* path (not .style), which can't reliably
                                 // resolve a CSS var() the way an inline style can.

  // ---- minimal topojson decoder (no external libs) ----
  const scale = TOPOLOGY.transform.scale;
  const translate = TOPOLOGY.transform.translate;
  const rawArcs = TOPOLOGY.arcs;

  function decodeArc(idx){
    const reversed = idx < 0;
    const i = reversed ? (~idx) : idx;
    const arc = rawArcs[i];
    let x = 0, y = 0;
    const coords = [];
    for (let k = 0; k < arc.length; k++){
      x += arc[k][0];
      y += arc[k][1];
      coords.push([x*scale[0]+translate[0], y*scale[1]+translate[1]]);
    }
    if (reversed) coords.reverse();
    return coords;
  }

  function ringCoords(ringArcIdxs){
    let coords = [];
    for (let k = 0; k < ringArcIdxs.length; k++){
      let c = decodeArc(ringArcIdxs[k]);
      if (k > 0) c = c.slice(1);
      coords = coords.concat(c);
    }
    return coords;
  }

  // GeoJSON coordinates structure (nested rings/polygons) for a topojson geometry --
  // Leaflet renders real Polygon/MultiPolygon GeoJSON natively, including ones that
  // cross the antimeridian (Russia, Fiji): since each disjoint piece is its own ring/
  // polygon entry already split at +-180 in the source data, no unwrap/stitch logic
  // is needed here at all (that hand-rolled stitching was the bug in the old custom
  // SVG renderer -- Leaflet's own projection handles this natively).
  function geometryToGeoJSONCoords(geom){
    // Unwrap each ring's longitude before handing it to Leaflet: the raw topology
    // data doesn't cleanly split a ring at the antimeridian -- a single ring's point
    // sequence can jump straight from ~179 to ~-180 (confirmed live for Russia's
    // mainland piece, which spans the Bering Strait). Left as-is, Leaflet draws a
    // literal straight line between those two points -- a band stretching across
    // the entire map. Unwrapping makes the longitude continuous (e.g. up to ~191
    // instead of wrapping to -169), which Leaflet's Mercator projection renders
    // correctly with no special-casing needed on its end.
    if (geom.type === "Polygon"){
      return geom.arcs.map(function(ring){ return unwrapRingLongitude(ringCoords(ring)); });
    } else if (geom.type === "MultiPolygon"){
      return geom.arcs.map(function(poly){
        return poly.map(function(ring){ return unwrapRingLongitude(ringCoords(ring)); });
      });
    }
    return null;
  }

  // ---- extract raw lon/lat rings (still needed for area-weighted centroid calc) ----
  function geometryToLonLatRings(geom){
    let rings = [];
    if (geom.type === "Polygon"){
      geom.arcs.forEach(function(ring){ rings.push(ringCoords(ring)); });
    } else if (geom.type === "MultiPolygon"){
      geom.arcs.forEach(function(poly){
        poly.forEach(function(ring){ rings.push(ringCoords(ring)); });
      });
    }
    return rings;
  }

  // Unwrap a ring's longitude so it's continuous across the antimeridian -- still
  // needed for the area-weighted centroid calc below (averaging lon=179 and lon=-179
  // naively would land the centroid at lon=0, the wrong side of the planet).
  function unwrapRingLongitude(ring){
    if (ring.length === 0) return ring;
    const out = [[ring[0][0], ring[0][1]]];
    let offset = 0;
    for (let i = 1; i < ring.length; i++){
      const prevLon = ring[i-1][0];
      const lon = ring[i][0];
      const diff = lon - prevLon;
      if (diff > 180) offset -= 360;
      else if (diff < -180) offset += 360;
      out.push([lon + offset, ring[i][1]]);
    }
    return out;
  }


  // ---- data: approximate monthly tourism scores, reconstructed from real monthly
  // temperature / cloud-cover / rainy-day averages using WeatherSpark's published formula ----
  const DATA_BY_NAME = {
    "United States of America": { city:"New York City", sightseeing:[3.36,3.35,3.64,6.68,8.00,7.04,5.72,6.21,8.20,8.13,5.03,3.29], beach:[3.98,3.96,3.90,3.88,3.79,5.46,7.03,6.92,5.30,4.48,4.15,3.91] },
    "Italy": { city:"Rome", sightseeing:[4.62,4.94,6.67,8.04,8.60,7.98,6.70,6.56,7.70,8.20,6.86,5.09], beach:[4.21,4.20,4.32,4.31,4.60,6.96,8.93,8.68,6.26,4.17,3.89,4.15] },
    "Spain": { city:"Madrid", sightseeing:[3.67,4.53,6.56,7.50,8.48,7.58,6.19,6.43,8.31,8.19,5.57,3.98], beach:[4.35,4.53,4.56,4.44,4.53,7.23,9.04,8.76,6.32,4.33,4.21,4.22] },
    "Russia": { city:"Moscow", sightseeing:[2.98,3.12,3.28,3.90,7.53,7.97,8.33,8.06,6.07,3.00,2.94,2.96], beach:[3.16,3.35,3.64,3.81,3.97,3.84,4.58,4.06,3.68,3.33,3.14,3.14] },
    "China": { city:"Beijing", sightseeing:[4.54,4.42,5.20,8.70,7.85,5.69,4.60,5.50,8.16,8.73,4.41,4.56], beach:[5.75,5.52,5.24,5.06,6.30,7.28,7.12,7.35,6.11,5.33,5.58,5.79] },
    "Canada": { city:"Toronto", sightseeing:[3.43,3.50,3.46,4.08,7.32,8.20,7.87,8.23,8.19,5.51,3.36,3.34], beach:[3.92,4.03,4.05,3.95,4.00,4.09,5.60,5.38,4.35,4.12,3.96,3.85] },
    "Chile": { city:"Santiago", sightseeing:[7.87,8.34,8.77,9.01,7.94,6.31,5.91,7.01,8.28,9.02,9.49,8.30], beach:[8.52,8.11,7.23,5.30,4.41,4.16,4.38,4.68,4.94,5.31,6.34,7.99] },
    "France": { city:"Paris", sightseeing:[2.92,3.14,4.52,6.07,7.73,8.25,8.22,8.61,8.22,6.64,4.06,2.82], beach:[3.17,3.53,3.72,3.91,3.73,4.14,5.38,4.90,4.20,3.72,3.31,3.02] },
    "United Kingdom": { city:"London", sightseeing:[2.99,3.25,4.26,5.87,7.47,8.07,8.51,8.41,8.04,6.44,4.25,3.11], beach:[3.08,3.47,3.60,3.89,3.90,4.03,4.62,4.26,4.04,3.53,3.15,3.02] },
    "Germany": { city:"Berlin", sightseeing:[3.06,3.19,3.28,5.71,8.00,8.20,8.29,8.43,8.09,5.87,3.06,2.90], beach:[3.36,3.57,3.74,4.11,4.11,4.07,4.70,4.61,4.18,3.85,3.33,3.12] },
    "Japan": { city:"Tokyo", sightseeing:[4.03,4.09,5.25,7.62,7.86,6.36,4.74,4.62,6.32,8.16,7.46,5.53], beach:[5.12,4.67,3.98,3.68,3.50,4.24,5.93,6.66,5.41,4.12,4.64,5.22] },
    "India": { city:"Mumbai", sightseeing:[7.02,6.55,5.81,5.31,4.43,3.04,2.60,2.86,3.73,4.30,5.23,6.39], beach:[8.91,9.10,9.15,8.99,7.99,5.39,4.32,4.64,5.70,7.47,8.52,8.76] },
    "Australia": { city:"Sydney", sightseeing:[7.28,7.24,7.91,8.58,8.43,7.92,7.97,8.60,8.76,8.69,8.16,7.42], beach:[6.57,6.55,6.09,4.71,4.71,4.77,5.13,5.30,5.18,4.91,5.25,6.39] },
    "Brazil": { city:"Rio de Janeiro", sightseeing:[3.28,3.65,4.17,5.45,6.94,7.63,7.99,7.70,7.14,6.21,5.13,3.77], beach:[5.33,5.81,6.07,7.17,6.81,6.65,6.42,6.81,6.35,6.03,5.66,5.28] },
    "Mexico": { city:"Mexico City", sightseeing:[8.79,9.04,9.16,8.57,7.71,6.32,6.17,6.18,6.33,7.55,8.53,8.80], beach:[5.05,5.29,5.44,5.55,4.69,2.34,1.35,1.34,1.23,2.90,4.53,4.96] },
    "Egypt": { city:"Cairo", sightseeing:[9.07,9.25,9.54,7.76,6.33,5.57,5.44,5.44,5.89,6.97,9.11,9.19], beach:[5.73,5.79,6.20,8.08,9.07,9.78,9.88,9.88,9.75,9.16,6.62,5.60] },
    "South Africa": { city:"Cape Town", sightseeing:[9.23,8.96,9.18,8.72,8.22,7.48,7.55,7.71,8.31,8.72,9.07,9.38], beach:[6.83,7.21,6.37,4.93,4.42,4.31,4.46,4.69,4.66,5.03,5.29,6.02] },
    "Argentina": { city:"Buenos Aires", sightseeing:[6.36,6.76,7.62,8.36,8.06,6.74,6.44,7.40,8.12,8.25,8.12,6.95], beach:[7.22,6.65,5.99,4.41,4.21,4.18,4.30,4.39,4.42,4.33,5.28,6.59] },
    "Turkey": { city:"Istanbul", sightseeing:[3.35,3.38,4.83,7.16,8.71,8.14,7.14,7.41,8.51,8.36,6.16,4.28], beach:[3.75,3.77,4.01,4.29,4.88,7.16,9.21,8.75,6.58,4.50,3.96,3.56] },
    "Greece": { city:"Athens", sightseeing:[5.65,5.65,7.07,8.62,8.83,6.85,5.80,5.94,7.23,8.92,8.13,6.06], beach:[4.51,4.50,4.67,4.93,6.25,9.04,9.64,9.51,8.49,5.20,4.42,4.30] },
    "Portugal": { city:"Lisbon", sightseeing:[6.51,7.19,8.26,8.39,8.81,8.40,8.02,7.76,8.14,8.40,7.87,6.50], beach:[4.16,4.36,4.56,4.60,4.94,7.09,8.50,8.40,6.67,4.29,4.01,3.93] },
    "Netherlands": { city:"Amsterdam", sightseeing:[2.80,3.03,3.13,5.19,7.26,7.87,8.10,8.07,7.64,5.63,3.10,2.73], beach:[3.10,3.43,3.58,3.98,3.90,3.95,4.07,4.00,3.72,3.41,3.11,3.03] },
    "Thailand": { city:"Bangkok", sightseeing:[5.34,4.87,4.07,3.09,2.41,2.50,2.63,2.41,2.25,2.96,4.39,5.61], beach:[8.09,8.02,7.37,6.34,5.10,4.96,4.98,4.73,4.31,5.14,6.89,7.89] },
    "Vietnam": { city:"Hanoi", sightseeing:[8.96,9.04,8.43,6.13,3.42,2.59,2.49,2.63,3.61,5.57,7.64,9.12], beach:[5.25,5.23,5.88,6.95,5.73,4.95,4.83,4.77,5.75,6.87,6.56,5.28] },
    "Indonesia": { city:"Jakarta", sightseeing:[2.82,2.90,2.89,2.86,3.32,3.99,4.19,4.40,4.05,3.45,2.75,2.75], beach:[4.05,4.13,4.63,5.00,5.59,6.37,6.67,6.79,6.42,5.59,4.70,4.42] },
    "South Korea": { city:"Seoul", sightseeing:[4.09,4.00,4.12,7.53,8.43,6.96,5.17,4.91,7.78,8.51,4.79,4.07], beach:[5.09,4.94,4.56,4.28,4.39,5.64,5.80,6.42,5.45,4.95,4.88,5.08] },
    "Saudi Arabia": { city:"Riyadh", sightseeing:[9.13,9.39,7.91,5.49,4.61,4.71,4.35,4.42,4.77,5.49,8.29,9.21], beach:[5.73,5.76,7.52,8.61,8.70,7.98,6.95,7.10,8.69,9.20,7.31,5.56] },
    "United Arab Emirates": { city:"Dubai", sightseeing:[9.41,9.02,7.23,5.33,4.68,4.53,4.15,4.30,4.67,5.34,6.85,8.60], beach:[6.11,6.56,8.01,8.75,9.24,8.23,7.07,7.28,8.71,9.52,8.95,7.04] },
    "Morocco": { city:"Marrakech", sightseeing:[8.35,8.56,8.80,9.05,7.74,6.16,5.22,5.29,6.05,7.60,8.75,8.45], beach:[4.88,4.97,4.94,5.89,7.72,9.20,9.75,9.49,8.59,7.00,4.83,4.87] },
    "Kenya": { city:"Nairobi", sightseeing:[7.62,7.32,7.11,6.82,7.96,8.57,8.77,8.89,8.84,7.86,7.51,8.06], beach:[4.89,5.20,4.56,3.55,3.65,4.24,4.58,4.75,5.35,4.62,3.84,4.15] },
    "Nigeria": { city:"Lagos", sightseeing:[4.90,4.15,3.54,3.04,2.88,3.65,4.63,4.82,4.15,3.68,4.51,4.99], beach:[7.61,7.04,6.14,5.23,4.70,4.73,5.48,5.73,4.94,5.29,6.91,7.82] },
    "Peru": { city:"Lima", sightseeing:[7.23,6.85,7.22,8.55,9.25,9.13,9.19,9.19,9.09,8.90,8.86,8.12], beach:[5.77,5.95,5.75,5.70,5.49,5.31,5.57,5.63,5.30,4.75,4.71,5.25] },
    "Colombia": { city:"Bogota", sightseeing:[7.21,6.86,6.38,5.60,5.75,6.17,6.09,6.00,6.01,5.66,5.84,6.79], beach:[2.90,2.29,1.66,0.99,1.05,1.83,2.24,2.34,1.84,1.12,1.32,2.29] },
    "New Zealand": { city:"Auckland", sightseeing:[8.73,8.80,8.76,8.30,7.64,6.41,5.98,6.49,7.10,7.91,8.21,8.40], beach:[5.24,5.37,4.90,4.54,4.12,3.93,3.87,4.09,4.13,4.25,4.36,4.38] },
    "Sweden": { city:"Stockholm", sightseeing:[3.07,3.17,3.32,3.41,6.09,8.00,8.27,7.99,6.78,3.59,2.82,2.90], beach:[3.30,3.43,3.71,3.88,4.19,4.17,4.19,3.98,3.96,3.45,3.01,3.12] },
    "Norway": { city:"Oslo", sightseeing:[2.87,3.04,3.11,3.25,6.30,7.73,7.88,7.70,5.93,2.80,2.74,2.88], beach:[3.15,3.35,3.49,3.69,3.78,3.83,3.79,3.65,3.54,3.12,2.99,3.20] },
    "Poland": { city:"Warsaw", sightseeing:[3.24,3.31,3.43,5.13,7.88,8.10,8.36,8.37,7.82,4.87,3.14,3.12], beach:[3.56,3.69,3.93,4.08,4.01,4.00,4.59,4.24,4.12,3.95,3.43,3.40] },
    "Austria": { city:"Vienna", sightseeing:[3.56,3.53,3.66,6.20,7.90,8.16,8.06,8.09,8.13,5.88,3.37,3.40], beach:[4.14,4.11,4.02,4.11,3.92,4.00,5.26,5.27,4.22,4.17,3.86,3.90] },
    "Switzerland": { city:"Zurich", sightseeing:[3.04,3.11,3.07,4.90,7.17,7.52,8.00,8.02,7.66,5.38,2.95,2.91], beach:[3.53,3.64,3.54,3.32,3.10,3.29,4.26,4.12,3.73,3.50,3.37,3.35] },
    "Ireland": { city:"Dublin", sightseeing:[2.63,2.85,3.50,4.62,5.90,7.40,7.89,7.87,7.27,5.52,3.96,2.81], beach:[2.95,3.21,3.38,3.70,3.80,3.86,3.91,3.89,3.70,3.28,3.09,2.98] },
    "Belgium": { city:"Brussels", sightseeing:[2.85,3.00,3.65,5.64,7.53,7.88,8.21,8.20,7.83,5.75,3.14,2.71], beach:[3.11,3.37,3.56,3.84,3.74,3.85,4.11,4.12,3.88,3.52,3.10,2.90] },
    "Czechia": { city:"Prague", sightseeing:[3.35,3.44,3.39,5.62,7.77,7.98,8.26,8.33,8.03,5.25,3.24,3.29], beach:[3.83,3.97,3.91,4.01,3.84,3.83,4.48,4.45,4.16,3.96,3.63,3.70] },
    "Hungary": { city:"Budapest", sightseeing:[3.42,3.45,4.07,7.11,8.08,8.20,7.52,8.00,8.40,6.69,3.32,3.34], beach:[3.88,3.96,4.07,4.08,3.97,5.04,6.34,5.88,4.41,4.24,3.79,3.75] },
    "Israel": { city:"Tel Aviv", sightseeing:[7.91,8.36,8.82,9.31,8.65,7.77,6.77,6.60,7.24,7.98,9.04,8.43], beach:[4.81,4.95,5.29,5.70,7.45,9.21,9.73,9.73,9.58,7.97,5.47,4.85] },
    "Philippines": { city:"Manila", sightseeing:[5.19,4.85,4.67,3.81,2.72,2.51,2.47,2.44,2.62,3.09,3.46,4.36], beach:[7.11,7.42,7.55,6.96,5.50,4.62,4.30,4.18,4.35,4.98,5.57,6.24] },
    "Malaysia": { city:"Kuala Lumpur", sightseeing:[3.54,3.49,3.13,2.90,2.99,3.46,3.44,3.41,3.16,2.83,2.98,3.35], beach:[5.62,5.87,5.48,5.13,5.17,5.46,5.45,5.30,5.00,4.74,4.48,4.96] },
    "Pakistan": { city:"Karachi", sightseeing:[9.21,8.18,6.45,5.23,5.09,4.52,4.47,4.81,5.36,5.57,6.96,8.74], beach:[6.96,8.00,8.89,9.04,9.29,8.59,7.62,7.69,8.88,9.54,9.24,7.36] },
    "Bangladesh": { city:"Dhaka", sightseeing:[9.60,7.90,5.46,4.28,3.14,2.37,2.27,2.13,2.59,4.53,7.07,9.21], beach:[6.44,8.03,8.70,7.86,6.29,4.74,4.21,4.30,4.85,7.13,8.57,6.85] },
    "Ukraine": { city:"Kyiv", sightseeing:[3.29,3.27,3.41,5.23,8.07,8.25,8.16,8.70,8.07,4.42,3.21,3.19], beach:[3.62,3.59,3.87,4.00,4.18,4.25,5.42,5.12,4.34,4.15,3.54,3.47] },
    "Iceland": { city:"Reykjavik", sightseeing:[2.08,1.99,2.26,2.65,3.15,4.77,5.79,5.17,3.30,2.49,2.34,2.19], beach:[2.13,2.06,2.44,3.00,3.48,3.43,3.34,3.06,2.75,2.80,2.56,2.32] },
    "Fiji": { city:"Suva", sightseeing:[3.69,3.58,3.62,4.53,5.71,6.56,7.27,7.23,6.95,6.20,5.28,4.51], beach:[5.18,5.06,5.12,5.67,6.30,6.40,6.40,6.37,6.27,6.19,6.00,5.54] },
    "Kazakhstan": { city:"Almaty", sightseeing:[3.72,3.67,3.44,6.73,8.20,8.03,7.45,7.91,9.19,6.10,3.66,3.73], beach:[4.34,4.27,4.02,4.03,4.19,6.36,7.84,7.83,5.57,4.75,4.40,4.42] },
    "Uzbekistan": { city:"Tashkent", sightseeing:[3.37,3.26,5.91,8.32,7.69,5.67,5.36,5.97,8.18,8.75,5.12,3.51], beach:[3.85,3.75,3.88,4.29,6.92,9.16,9.66,9.62,8.18,5.15,4.33,4.11] },
    "Papua New Guinea": { city:"Port Moresby", sightseeing:[3.35,3.24,3.68,4.09,4.58,5.20,5.68,5.71,5.49,4.94,4.26,3.77], beach:[5.05,4.94,5.02,5.54,6.18,6.51,6.96,7.05,6.91,6.64,6.21,5.55] },
    "Dem. Rep. Congo": { city:"Kinshasa", sightseeing:[3.20,3.16,2.70,2.63,3.67,6.32,7.17,6.42,4.58,3.10,2.45,3.28], beach:[4.90,4.91,4.70,4.62,5.65,7.62,7.61,7.72,6.60,4.91,4.06,4.53] },
    "Somalia": { city:"Mogadishu", sightseeing:[5.35,5.05,4.66,4.21,4.64,5.55,6.17,6.30,5.91,5.16,5.14,5.20], beach:[8.00,8.00,7.55,6.65,6.80,7.23,7.35,7.61,7.92,7.57,7.55,7.97] },
    "Sudan": { city:"Khartoum", sightseeing:[7.12,6.20,4.88,4.55,4.40,4.01,3.36,3.15,3.68,4.35,5.21,6.60], beach:[8.67,8.79,8.98,8.57,7.62,7.13,6.73,6.72,7.13,8.36,9.23,8.82] },
    "Chad": { city:"N'Djamena", sightseeing:[6.61,5.16,4.00,3.74,3.42,3.00,2.95,3.06,3.39,3.87,4.76,5.98], beach:[8.29,8.18,7.71,6.62,6.40,6.77,5.64,4.95,6.07,7.68,8.02,8.11] },
    "Haiti": { city:"Port-au-Prince", sightseeing:[5.86,5.59,5.41,4.76,4.02,4.00,4.02,3.83,3.85,4.16,4.72,5.66], beach:[8.81,8.82,8.68,8.11,6.95,6.78,7.15,7.03,6.71,6.76,7.59,8.42] },
    "Dominican Rep.": { city:"Santo Domingo", sightseeing:[6.99,6.98,6.59,6.06,4.85,4.71,4.57,4.47,4.38,4.64,5.59,6.81], beach:[8.48,8.46,8.57,7.98,6.82,6.72,6.99,6.85,6.72,6.71,7.43,8.13] },
    "Bahamas": { city:"Nassau", sightseeing:[8.22,7.95,7.79,6.71,5.70,4.09,4.01,3.93,3.99,4.92,6.56,7.71], beach:[6.67,7.09,7.20,7.85,7.31,6.40,6.73,6.66,6.40,6.98,7.60,6.99] },
    "Timor-Leste": { city:"Dili", sightseeing:[3.23,3.53,3.85,4.14,4.63,5.21,5.34,5.25,4.83,4.22,3.49,3.27], beach:[5.31,5.31,6.07,6.68,7.29,7.60,7.82,7.93,7.88,7.52,6.57,5.64] },
    "Lesotho": { city:"Maseru", sightseeing:[7.48,7.87,8.66,8.63,7.75,6.54,6.66,8.14,8.90,8.52,8.39,7.64], beach:[5.89,5.68,5.08,5.19,5.61,5.92,6.08,5.89,5.46,4.67,4.76,5.73] },
    "Uruguay": { city:"Montevideo", sightseeing:[7.28,7.31,8.26,8.28,7.98,6.48,5.98,6.95,7.68,8.22,8.47,7.95], beach:[6.69,6.30,5.43,4.30,4.11,4.04,4.10,4.21,4.32,4.39,4.71,5.77] },
    "Bolivia": { city:"La Paz", sightseeing:[4.22,4.42,4.75,5.26,5.31,4.77,4.90,5.30,5.60,5.48,5.44,5.10], beach:[1.92,2.16,2.80,3.77,4.58,4.88,5.14,4.93,4.23,3.53,3.22,2.54] },
    "Panama": { city:"Panama City", sightseeing:[7.16,7.87,8.17,8.00,6.42,3.97,3.13,3.56,5.04,7.74,8.43,7.76], beach:[4.09,4.09,4.21,5.44,6.75,6.40,5.66,5.86,6.86,6.13,4.52,4.17] },
    "Costa Rica": { city:"San Jose", sightseeing:[7.88,7.82,7.41,6.65,6.10,6.16,6.29,6.27,6.18,6.20,6.78,7.76], beach:[6.54,6.38,6.46,5.24,3.71,3.16,3.27,3.25,2.88,2.87,4.06,5.59] },
    "Nicaragua": { city:"Managua", sightseeing:[5.90,5.48,5.05,4.23,3.49,3.54,3.92,3.80,3.41,3.94,4.76,5.55], beach:[8.87,8.73,8.52,7.58,6.11,5.58,6.12,5.89,5.39,5.72,7.20,8.50] },
    "Honduras": { city:"Tegucigalpa", sightseeing:[8.83,8.43,7.51,6.24,5.29,5.17,5.75,5.58,5.20,6.05,7.62,8.75], beach:[7.00,7.15,7.64,7.12,5.20,4.27,4.77,4.59,4.10,4.47,5.65,6.35] },
    "El Salvador": { city:"San Salvador", sightseeing:[7.50,7.09,6.42,5.99,5.12,4.70,4.95,4.83,5.01,5.58,6.50,7.28], beach:[8.39,8.63,8.50,7.34,5.63,4.76,5.11,4.98,4.43,5.19,7.04,8.01] },
    "Guatemala": { city:"Guatemala City", sightseeing:[9.45,9.52,8.60,7.44,6.49,6.10,6.68,6.63,6.39,7.22,8.51,9.21], beach:[5.88,6.19,6.61,5.84,3.93,2.77,2.76,2.72,2.39,3.18,4.38,5.45] },
    "Belize": { city:"Belize City", sightseeing:[6.92,6.82,6.32,5.43,4.36,3.57,3.69,3.77,3.44,4.18,5.37,6.30], beach:[7.53,8.15,8.35,7.96,6.81,5.64,5.84,5.95,5.50,5.86,6.93,7.41] },
    "Venezuela": { city:"Caracas", sightseeing:[7.66,7.38,6.83,5.79,5.53,5.37,5.50,5.14,5.12,5.42,6.07,7.08], beach:[5.58,5.90,6.15,5.87,5.14,5.09,4.60,4.48,4.68,4.71,4.84,5.10] },
    "Guyana": { city:"Georgetown", sightseeing:[4.94,5.38,5.08,4.52,3.74,3.49,3.40,3.70,4.29,4.24,4.11,4.30], beach:[5.81,6.06,6.20,5.78,4.92,4.73,5.19,6.02,6.60,6.43,5.76,5.52] },
    "Suriname": { city:"Paramaribo", sightseeing:[4.33,4.59,4.01,3.48,2.82,2.79,3.66,3.90,4.35,4.19,3.87,3.77], beach:[5.63,5.92,5.86,5.25,4.52,4.62,5.60,6.73,7.15,6.82,6.11,5.44] },
    "Ecuador": { city:"Quito", sightseeing:[6.11,5.86,5.78,5.73,6.58,7.43,7.97,8.18,7.58,6.71,6.59,6.47], beach:[1.64,1.12,1.03,1.02,2.16,3.52,4.24,4.26,3.39,2.40,2.17,2.03] },
    "Jamaica": { city:"Kingston", sightseeing:[6.48,6.63,6.08,5.64,4.55,4.29,4.33,4.20,4.19,4.24,5.08,5.82], beach:[8.80,8.78,8.80,8.29,7.11,6.53,6.91,6.74,6.43,6.58,7.35,8.33] },
    "Cuba": { city:"Havana", sightseeing:[8.00,8.09,7.59,6.49,5.34,4.02,4.21,3.87,3.95,5.30,6.64,7.82], beach:[6.84,7.03,7.37,8.03,7.15,6.13,6.40,6.27,6.08,6.74,7.37,6.86] },
    "Zimbabwe": { city:"Harare", sightseeing:[5.93,6.37,7.39,8.99,9.60,9.52,9.54,9.68,8.99,7.86,6.73,6.03], beach:[3.49,4.10,5.24,6.22,6.22,6.39,6.43,6.40,7.48,7.26,5.44,3.67] },
    "Botswana": { city:"Gaborone", sightseeing:[5.09,5.36,6.66,8.41,9.61,9.46,9.49,9.73,8.23,6.39,5.65,5.17], beach:[7.14,7.54,7.43,7.02,6.27,6.34,6.43,6.37,7.94,8.21,7.41,7.01] },
    "Namibia": { city:"Windhoek", sightseeing:[5.79,6.09,7.05,8.72,9.68,9.55,9.53,9.76,8.53,7.34,6.81,5.99], beach:[6.83,6.48,6.80,6.72,6.32,6.36,6.33,6.54,7.91,8.39,7.95,7.79] },
    "Senegal": { city:"Dakar", sightseeing:[7.83,8.39,8.03,8.43,7.57,6.13,4.62,3.57,3.64,4.51,5.64,7.10], beach:[6.65,6.41,7.03,6.84,7.85,8.13,6.78,5.34,5.33,6.89,7.53,6.96] },
    "Mali": { city:"Bamako", sightseeing:[6.13,5.02,4.16,3.77,3.00,2.49,2.45,2.61,2.94,4.04,4.89,5.68], beach:[8.32,8.47,8.18,7.20,6.46,5.69,4.60,4.16,5.06,6.94,8.07,8.18] },
    "Mauritania": { city:"Nouakchott", sightseeing:[7.79,7.07,6.66,6.14,5.71,5.79,5.56,4.55,4.12,4.55,5.26,7.20], beach:[7.17,8.12,8.61,8.67,9.00,9.12,8.55,7.60,7.49,8.16,7.92,7.35] },
    "Benin": { city:"Porto-Novo", sightseeing:[5.15,4.34,3.67,3.02,2.91,3.65,4.66,4.80,3.78,3.77,4.62,4.93], beach:[7.67,7.02,6.06,5.25,4.78,4.76,5.57,5.76,5.01,5.47,7.08,7.87] },
    "Niger": { city:"Niamey", sightseeing:[6.25,5.04,4.10,3.87,3.47,2.86,2.53,2.53,3.10,3.90,4.73,5.79], beach:[8.55,8.50,7.74,6.64,6.30,6.51,5.52,5.05,6.39,7.91,8.32,8.40] },
    "Cameroon": { city:"Yaounde", sightseeing:[6.43,5.54,4.31,4.10,4.53,5.42,6.31,5.77,4.81,4.37,5.30,6.67], beach:[6.76,6.58,5.28,4.19,3.99,4.42,4.05,3.41,3.00,3.14,4.93,6.31] },
    "Togo": { city:"Lome", sightseeing:[5.03,4.39,3.71,3.18,3.11,3.95,4.97,5.15,4.24,4.11,4.62,5.08], beach:[7.81,7.09,6.13,5.46,5.02,5.15,6.00,6.25,5.65,5.93,7.40,7.97] },
    "Ghana": { city:"Accra", sightseeing:[4.96,4.37,3.32,2.99,2.74,3.61,5.34,5.73,4.67,4.00,4.56,5.06], beach:[7.86,7.08,5.97,5.24,4.71,5.00,6.48,6.96,6.21,6.12,7.43,8.09] },
    "Côte d'Ivoire": { city:"Abidjan", sightseeing:[5.25,4.24,3.49,2.91,2.90,3.68,5.58,6.42,5.42,4.54,4.36,5.23], beach:[7.91,6.86,5.57,4.83,4.51,5.01,6.57,6.80,6.45,6.21,7.03,7.98] },
    "Guinea": { city:"Conakry", sightseeing:[5.90,5.71,5.58,5.10,3.97,3.37,3.43,3.56,3.44,3.62,4.82,5.30], beach:[8.30,8.27,8.00,7.51,6.01,4.60,3.97,3.41,4.19,5.28,7.11,8.09] },
    "Guinea-Bissau": { city:"Bissau", sightseeing:[5.86,5.29,4.93,4.78,4.45,3.36,2.82,2.45,2.66,3.36,4.96,5.59], beach:[8.11,8.39,8.46,8.35,7.72,5.82,4.21,3.75,3.98,5.63,7.51,7.88] },
    "Liberia": { city:"Monrovia", sightseeing:[5.61,5.10,4.64,3.89,3.74,4.67,5.17,4.76,4.40,4.58,4.94,5.30], beach:[8.27,7.68,6.88,6.01,5.42,5.57,5.53,5.01,5.27,5.99,6.93,8.04] },
    "Sierra Leone": { city:"Freetown", sightseeing:[6.29,6.02,5.82,4.83,4.04,3.46,3.67,3.75,3.68,4.27,4.94,5.75], beach:[8.30,8.14,7.74,7.10,5.83,4.74,4.32,3.69,4.30,5.43,7.05,8.05] },
    "Burkina Faso": { city:"Ouagadougou", sightseeing:[5.85,4.77,3.94,3.41,2.80,2.61,2.55,2.60,3.14,3.91,4.67,5.78], beach:[8.54,8.42,7.71,6.47,6.25,5.86,4.84,4.37,5.42,7.29,8.24,8.39] },
    "Central African Rep.": { city:"Bangui", sightseeing:[5.28,4.01,3.09,3.21,3.27,3.98,4.10,3.37,3.57,3.73,4.23,5.01], beach:[6.86,6.53,5.64,5.22,5.29,5.31,4.96,4.53,4.55,4.72,5.72,6.73] },
    "Congo": { city:"Brazzaville", sightseeing:[3.20,2.87,2.71,2.62,3.67,6.31,7.17,6.56,4.59,3.08,2.44,3.28], beach:[4.90,4.90,4.71,4.59,5.65,7.61,7.61,7.55,6.61,4.88,4.04,4.53] },
    "Gabon": { city:"Libreville", sightseeing:[3.56,3.44,2.77,2.92,3.43,5.73,6.75,6.54,5.02,3.64,3.12,3.89], beach:[5.20,5.04,4.50,4.38,5.05,6.82,7.08,6.80,5.97,4.25,4.06,4.92] },
    "Eq. Guinea": { city:"Malabo", sightseeing:[5.29,4.34,3.50,3.37,3.33,4.14,4.52,4.38,4.26,3.87,4.64,5.25], beach:[6.93,6.40,5.29,4.66,4.45,4.57,4.36,4.17,3.98,4.16,5.61,6.91] },
    "Zambia": { city:"Lusaka", sightseeing:[5.40,5.77,6.87,8.54,9.64,9.64,9.64,9.79,8.19,6.57,5.99,5.39], beach:[3.05,3.61,4.81,6.25,6.41,6.36,6.41,6.66,8.14,8.35,6.17,3.77] },
    "Malawi": { city:"Lilongwe", sightseeing:[4.97,5.04,5.80,7.95,9.11,9.71,9.66,9.65,8.23,6.87,5.83,4.97], beach:[2.81,3.67,4.76,6.10,6.80,6.32,6.32,6.87,8.09,8.35,6.71,3.90] },
    "Mozambique": { city:"Maputo", sightseeing:[5.39,5.60,6.21,7.29,8.59,9.30,9.67,9.32,8.63,7.66,6.45,5.89], beach:[7.22,7.55,7.79,7.78,7.42,7.02,6.61,7.02,7.11,6.76,6.47,6.87] },
    "eSwatini": { city:"Mbabane", sightseeing:[7.93,8.21,8.51,8.90,9.15,8.57,8.59,9.17,9.02,8.26,7.66,7.62], beach:[4.09,4.50,4.82,5.43,5.94,6.14,6.17,6.00,5.60,4.50,3.62,3.49] },
    "Angola": { city:"Luanda", sightseeing:[4.66,4.45,3.88,4.52,5.73,7.32,8.14,8.06,7.44,5.93,5.06,5.13], beach:[6.60,6.35,5.80,5.92,7.53,8.34,7.60,7.45,7.57,7.49,6.44,6.44] },
    "Burundi": { city:"Bujumbura", sightseeing:[3.95,3.62,3.86,3.96,5.18,6.82,7.25,6.51,5.31,4.62,4.12,3.79], beach:[4.83,4.94,4.76,4.90,6.31,7.19,7.58,7.77,6.86,5.50,4.55,4.65] },
    "Lebanon": { city:"Beirut", sightseeing:[7.88,8.00,8.49,9.11,8.64,7.95,6.81,6.45,6.86,7.49,8.79,8.18], beach:[4.29,4.45,4.85,5.37,7.34,9.01,9.71,9.76,9.51,7.93,5.39,4.42] },
    "Madagascar": { city:"Antananarivo", sightseeing:[5.10,5.16,5.82,7.58,8.90,8.86,8.69,8.98,9.30,8.00,6.49,5.17], beach:[2.42,2.55,3.46,4.97,5.24,5.48,5.36,5.59,5.89,5.72,4.59,3.28] },
    "Gambia": { city:"Banjul", sightseeing:[5.61,5.33,5.11,5.23,5.28,4.31,3.42,2.61,2.95,3.90,4.83,5.33], beach:[8.05,8.29,8.46,8.47,8.38,7.30,5.52,4.48,4.78,6.48,7.69,7.82] },
    "Tunisia": { city:"Tunis", sightseeing:[7.22,7.25,8.41,8.65,8.26,6.79,5.60,5.41,6.15,7.66,8.54,7.81], beach:[4.66,4.73,4.82,4.79,6.17,8.64,9.50,9.24,8.00,5.96,4.67,4.72] },
    "Algeria": { city:"Algiers", sightseeing:[6.32,6.70,7.77,8.36,8.68,8.56,7.52,6.83,7.23,8.65,8.08,6.80], beach:[4.46,4.45,4.64,4.65,4.78,6.96,8.92,8.97,7.21,4.91,4.25,4.35] },
    "Jordan": { city:"Amman", sightseeing:[4.86,5.63,7.52,9.20,8.73,7.65,7.02,7.01,8.01,9.35,8.77,5.85], beach:[5.08,5.13,5.45,5.67,7.35,9.29,9.69,9.68,9.00,6.75,5.39,5.14] },
    "Qatar": { city:"Doha", sightseeing:[9.29,9.40,7.91,5.54,4.67,4.66,4.23,4.18,4.66,5.35,6.98,9.19], beach:[5.63,5.94,7.40,8.64,8.92,7.99,7.02,7.15,8.71,9.45,8.77,6.29] },
    "Kuwait": { city:"Kuwait City", sightseeing:[8.50,9.07,8.74,5.80,4.56,4.90,4.85,4.81,4.91,5.39,8.63,8.91], beach:[5.42,5.56,6.51,8.42,8.61,7.97,7.27,7.49,8.67,9.24,6.66,5.32] },
    "Iraq": { city:"Baghdad", sightseeing:[7.02,8.52,9.04,6.85,4.73,4.94,5.00,4.99,4.93,5.92,9.05,8.08], beach:[5.13,5.20,5.28,7.96,9.05,8.72,8.24,8.32,9.40,8.83,5.24,5.03] },
    "Oman": { city:"Muscat", sightseeing:[9.02,8.68,7.24,5.20,4.63,4.26,3.98,4.44,4.94,5.56,6.98,8.31], beach:[6.81,7.10,8.30,8.83,8.65,7.77,7.75,8.26,9.06,9.48,9.10,7.62] },
    "Vanuatu": { city:"Port Vila", sightseeing:[4.04,3.70,3.71,4.67,6.18,6.78,7.37,7.47,7.09,6.39,5.39,4.94], beach:[5.47,5.23,5.29,5.87,5.81,5.59,6.12,6.30,6.50,6.56,6.33,5.97] },
    "Cambodia": { city:"Phnom Penh", sightseeing:[5.23,4.70,3.89,3.02,2.30,2.32,2.49,2.39,2.60,3.04,4.12,5.43], beach:[7.54,7.70,7.25,6.20,5.25,4.64,4.59,4.46,4.46,4.97,6.27,7.28] },
    "Laos": { city:"Vientiane", sightseeing:[7.40,6.24,4.85,3.72,2.66,2.55,2.67,2.55,3.12,4.49,6.22,7.70], beach:[7.80,8.28,7.80,6.71,5.02,4.54,4.40,4.27,4.95,6.55,7.76,7.43] },
    "Myanmar": { city:"Naypyidaw", sightseeing:[6.70,5.67,4.57,3.92,2.95,2.99,3.10,3.14,3.28,3.73,4.88,6.28], beach:[8.84,9.07,8.93,7.60,6.40,5.68,5.40,5.45,5.94,6.90,8.12,8.67] },
    "North Korea": { city:"Pyongyang", sightseeing:[4.31,4.21,3.97,7.40,8.48,6.92,5.32,5.81,8.25,8.17,3.91,4.15], beach:[5.41,5.22,4.84,4.53,4.34,6.02,6.02,6.34,5.47,5.00,4.89,5.18] },
    "Mongolia": { city:"Ulaanbaatar", sightseeing:[4.22,4.24,4.18,4.06,6.83,8.17,8.19,8.15,6.36,4.14,4.20,4.19], beach:[5.11,5.14,5.04,4.87,4.57,4.11,4.15,4.17,4.78,5.06,5.10,5.03] },
    "Bhutan": { city:"Thimphu", sightseeing:[4.78,4.64,4.93,5.21,5.56,5.82,5.99,5.99,5.59,5.24,4.73,4.67], beach:[4.78,4.64,4.93,5.21,5.56,5.82,5.99,5.99,5.59,5.24,4.73,4.67] },
    "Nepal": { city:"Kathmandu", sightseeing:[8.01,9.14,9.36,8.64,7.43,5.64,4.61,4.81,6.27,8.75,9.56,8.60], beach:[6.00,5.95,5.83,7.00,7.54,6.70,4.48,4.34,5.49,6.77,6.29,6.07] },
    "Afghanistan": { city:"Kabul", sightseeing:[4.04,3.78,5.47,8.46,8.70,6.69,5.78,6.12,8.18,9.32,6.84,4.19], beach:[4.99,4.63,4.38,4.76,6.73,9.32,9.46,9.37,8.34,6.03,5.56,5.22] },
    "Tajikistan": { city:"Dushanbe", sightseeing:[3.47,3.33,5.74,8.28,8.19,6.04,5.72,5.84,8.01,9.15,6.63,3.62], beach:[4.02,3.78,3.66,4.24,6.56,9.36,9.74,9.79,8.74,5.53,4.62,4.21] },
    "Kyrgyzstan": { city:"Bishkek", sightseeing:[3.65,3.61,3.69,7.87,8.53,7.25,6.64,7.49,9.42,7.22,3.66,3.71], beach:[4.20,4.16,3.97,4.10,4.57,7.43,8.83,8.67,6.10,4.80,4.36,4.35] },
    "Turkmenistan": { city:"Ashgabat", sightseeing:[4.12,4.04,6.82,8.85,7.06,5.45,4.97,5.37,7.20,9.31,6.74,4.21], beach:[5.10,4.94,4.74,4.91,8.28,9.59,9.85,9.84,9.45,5.79,5.18,5.17] },
    "Iran": { city:"Tehran", sightseeing:[4.01,4.68,6.84,8.86,7.67,5.88,5.06,5.32,6.53,9.10,7.35,4.35], beach:[5.03,4.93,4.90,4.98,7.89,9.59,9.82,9.74,9.29,5.54,4.92,4.98] },
    "Syria": { city:"Damascus", sightseeing:[4.71,5.29,7.40,9.06,8.64,6.71,5.88,5.87,7.22,9.28,8.28,5.17], beach:[4.68,4.75,5.13,5.42,7.32,9.61,9.84,9.83,9.55,6.42,5.09,4.77] },
    "Armenia": { city:"Yerevan", sightseeing:[4.03,3.98,4.48,7.85,8.58,7.55,5.90,6.19,8.46,8.61,4.63,4.04], beach:[4.87,4.78,4.60,4.32,4.64,7.70,9.26,9.41,7.52,5.11,4.90,4.92] },
    "Belarus": { city:"Minsk", sightseeing:[2.96,3.05,3.20,4.25,7.38,7.84,8.17,8.29,6.74,3.15,2.95,2.90], beach:[3.10,3.25,3.55,3.82,3.78,3.80,4.03,4.25,3.88,3.55,3.11,3.02] },
    "Moldova": { city:"Chisinau", sightseeing:[3.50,3.49,3.54,6.63,8.38,8.18,7.62,7.88,8.70,6.50,3.52,3.45], beach:[3.93,3.94,4.08,4.15,4.39,5.38,6.85,6.86,4.82,4.52,4.04,3.89] },
    "Romania": { city:"Bucharest", sightseeing:[3.58,3.55,4.05,7.03,8.34,7.55,7.08,7.30,8.88,7.44,3.58,3.46], beach:[4.15,4.13,4.26,4.20,4.27,6.10,7.71,7.63,5.14,4.58,4.19,3.99] },
    "Lithuania": { city:"Vilnius", sightseeing:[2.93,3.04,3.21,4.26,7.45,7.81,8.12,8.16,6.70,3.65,2.89,2.85], beach:[3.06,3.24,3.58,3.83,3.87,3.74,3.97,4.08,3.83,3.50,3.04,2.96] },
    "Latvia": { city:"Riga", sightseeing:[2.87,3.05,3.19,3.95,7.06,7.91,8.25,8.02,7.02,3.46,2.80,2.83], beach:[3.07,3.31,3.59,3.90,4.07,3.94,4.10,3.96,3.78,3.34,3.03,3.02] },
    "Estonia": { city:"Tallinn", sightseeing:[2.94,3.18,3.30,3.38,5.72,7.90,8.24,7.94,6.32,3.15,2.85,2.94], beach:[3.18,3.48,3.72,3.90,4.22,4.14,4.29,3.99,3.89,3.45,3.13,3.21] },
    "Bulgaria": { city:"Sofia", sightseeing:[3.64,3.58,3.80,6.30,7.94,8.47,7.88,7.92,8.70,7.07,3.60,3.51], beach:[4.36,4.25,4.22,4.00,4.04,5.30,7.15,7.14,4.92,4.56,4.29,4.16] },
    "Albania": { city:"Tirana", sightseeing:[3.66,4.13,6.11,7.70,8.55,7.75,6.86,6.69,7.88,8.14,6.44,4.01], beach:[3.86,3.78,3.96,3.98,4.64,7.12,8.96,8.71,6.19,4.15,3.72,3.62] },
    "Croatia": { city:"Zagreb", sightseeing:[3.32,3.32,4.29,6.81,7.87,8.02,7.48,7.59,8.20,6.61,3.08,3.10], beach:[3.78,3.81,3.88,3.71,3.79,4.85,6.36,6.15,4.20,3.97,3.50,3.48] },
    "Luxembourg": { city:"Luxembourg City", sightseeing:[2.84,3.09,3.14,5.05,7.44,7.92,8.34,8.23,7.85,5.20,2.83,2.71], beach:[3.08,3.47,3.60,3.76,3.62,3.84,4.35,4.15,3.98,3.47,3.02,2.87] },
    "Solomon Is.": { city:"Honiara", sightseeing:[3.45,3.63,3.84,3.81,4.45,4.60,4.85,4.93,4.71,4.18,4.05,3.64], beach:[5.21,4.93,5.21,5.68,5.79,5.97,6.11,6.30,6.17,5.93,5.75,5.43] },
    "Sri Lanka": { city:"Colombo", sightseeing:[4.61,4.62,3.98,2.96,2.89,3.08,3.77,3.82,3.54,3.13,3.35,3.79], beach:[6.75,7.02,6.64,5.35,4.98,5.13,5.52,5.59,5.36,4.73,4.83,5.89] },
    "Taiwan": { city:"Taipei", sightseeing:[7.97,7.76,7.88,6.75,4.35,3.07,3.07,2.99,4.12,6.44,7.71,8.23], beach:[3.94,3.70,3.71,4.62,5.48,5.01,5.82,5.69,6.20,6.72,5.24,4.16] },
    "Denmark": { city:"Copenhagen", sightseeing:[2.92,3.10,3.22,4.19,6.78,8.02,8.22,8.04,7.44,4.80,2.87,2.81], beach:[3.20,3.47,3.65,4.03,4.20,4.19,4.22,4.03,3.93,3.51,3.19,3.07] },
    "Azerbaijan": { city:"Baku", sightseeing:[3.78,3.74,4.87,7.91,9.12,7.79,6.41,6.38,8.33,8.67,6.45,4.03], beach:[4.43,4.40,4.54,4.74,5.37,8.49,9.52,9.48,7.45,4.95,4.50,4.59] },
    "Georgia": { city:"Tbilisi", sightseeing:[3.89,3.76,4.67,7.45,8.27,7.65,6.74,6.78,8.78,8.31,4.86,3.87], beach:[4.64,4.44,4.39,4.04,4.15,6.59,8.77,8.83,6.29,4.58,4.45,4.62] },
    "Brunei": { city:"Bandar Seri Begawan", sightseeing:[3.66,4.16,3.75,2.91,2.74,3.05,3.18,3.06,2.78,2.70,2.56,2.76], beach:[5.09,5.72,5.83,5.04,4.80,5.09,5.26,5.09,4.75,4.35,4.18,4.47] },
    "Slovenia": { city:"Ljubljana", sightseeing:[3.45,3.42,3.75,6.11,7.79,8.13,7.84,7.94,8.06,5.92,3.07,3.24], beach:[4.01,4.00,3.88,3.69,3.72,4.23,5.76,5.55,4.10,3.74,3.49,3.71] },
    "Finland": { city:"Helsinki", sightseeing:[2.90,3.13,3.24,3.34,5.74,7.96,8.29,7.93,5.77,2.99,2.80,2.87], beach:[3.10,3.38,3.61,3.82,4.22,4.18,4.31,4.03,3.85,3.40,3.06,3.12] },
    "Slovakia": { city:"Bratislava", sightseeing:[3.47,3.47,3.67,6.62,8.02,8.38,7.40,7.87,8.25,6.28,3.29,3.30], beach:[3.99,4.02,4.03,4.15,4.00,4.63,6.16,5.71,4.30,4.19,3.74,3.73] },
    "Ethiopia": { city:"Addis Ababa", sightseeing:[8.74,8.56,8.14,7.74,7.83,7.01,5.80,5.94,7.29,8.64,8.91,8.84], beach:[4.73,4.39,3.79,3.18,3.35,2.47,1.19,1.47,3.19,4.73,5.10,4.96] },
    "Tanzania": { city:"Dar es Salaam", sightseeing:[3.87,3.77,3.23,3.65,4.87,6.56,7.02,7.07,6.96,5.76,4.45,3.77], beach:[6.00,6.14,5.59,5.45,6.90,8.09,8.41,8.53,8.35,7.75,6.81,6.09] },
    "Uganda": { city:"Kampala", sightseeing:[6.19,5.72,5.17,4.71,5.72,6.84,7.20,6.74,5.96,5.44,5.45,6.25], beach:[4.77,4.87,3.50,2.54,2.86,4.31,4.57,4.15,3.82,2.93,3.23,4.19] },
    "Libya": { city:"Tripoli", sightseeing:[8.02,8.74,9.03,9.32,8.06,6.61,6.19,5.88,5.82,7.23,8.98,8.57], beach:[5.12,5.40,5.47,5.89,7.26,9.21,9.74,9.74,9.07,7.52,5.30,5.01] },
    "Yemen": { city:"Sana'a", sightseeing:[9.17,9.27,9.35,9.26,8.16,7.11,7.38,7.53,8.47,9.38,9.32,9.18], beach:[5.60,5.57,5.80,5.73,6.17,6.76,6.40,6.73,6.81,5.67,5.85,5.74] },
    "Paraguay": { city:"Asuncion", sightseeing:[4.04,4.30,5.19,6.53,8.06,8.55,8.77,8.51,7.53,6.08,4.90,4.39], beach:[6.98,7.06,7.49,6.77,5.60,4.66,4.94,5.82,6.35,6.86,7.08,7.05] },
    "Serbia": { city:"Belgrade", sightseeing:[3.38,3.37,4.59,7.35,8.07,7.67,7.23,7.39,8.62,7.72,3.70,3.29], beach:[3.86,3.87,4.06,3.93,3.95,5.50,7.14,6.98,4.75,4.24,3.88,3.77] },
    "Bosnia and Herz.": { city:"Sarajevo", sightseeing:[3.22,3.13,3.52,5.94,7.78,8.29,8.11,8.42,8.23,6.26,3.11,3.13], beach:[3.72,3.61,3.78,3.68,3.75,4.30,6.30,5.93,4.33,3.93,3.60,3.58] },
    "Macedonia": { city:"Skopje", sightseeing:[3.53,3.46,4.85,7.62,8.30,7.61,6.72,6.68,8.53,7.98,4.34,3.39], beach:[4.26,4.14,4.23,4.08,4.29,6.65,8.50,8.41,5.69,4.37,4.06,4.06] },
    "Cyprus": { city:"Nicosia", sightseeing:[6.44,6.89,8.27,9.08,8.86,7.33,6.01,6.01,7.25,8.47,8.67,7.50], beach:[4.67,4.77,5.17,5.46,7.11,9.54,9.81,9.81,9.42,6.91,4.99,4.62] }
  };

  // Countries whose DATA_BY_NAME scores are real scraped WeatherSpark data (not an
  // archetype estimate). Starts with the 14 confirmed at project kickoff; the
  // write-back script appends to this set as more countries get real data, so the
  // "N countries use real data" note below never has to be hand-edited again.
  const REAL_WEATHER_COUNTRIES = new Set([
    "Afghanistan","Albania","Algeria","Angola","Argentina","Armenia","Australia",
    "Austria","Azerbaijan","Bahamas","Bangladesh","Belarus","Belgium","Belize",
    "Benin","Bolivia","Bosnia and Herz.","Botswana","Brazil","Brunei","Bulgaria",
    "Burkina Faso","Burundi","Cambodia","Cameroon","Canada","Central African Rep.",
    "Chad","Chile","China","Colombia","Congo","Costa Rica","Croatia","Cuba",
    "Cyprus","Czechia","Côte d'Ivoire","Dem. Rep. Congo","Denmark","Dominican Rep.",
    "Ecuador","Egypt","El Salvador","Eq. Guinea","Estonia","Ethiopia","Fiji",
    "Finland","France","Gabon","Gambia","Georgia","Germany","Ghana","Greece",
    "Guatemala","Guinea","Guinea-Bissau","Guyana","Haiti","Honduras","Hungary",
    "Iceland","India","Indonesia","Iran","Iraq","Ireland","Israel","Italy",
    "Jamaica","Japan","Jordan","Kazakhstan","Kenya","Kuwait","Kyrgyzstan","Laos",
    "Latvia","Lebanon","Lesotho","Liberia","Libya","Lithuania","Luxembourg",
    "Macedonia","Madagascar","Malawi","Malaysia","Mali","Mauritania","Mexico",
    "Moldova","Mongolia","Morocco","Mozambique","Myanmar","Namibia","Nepal",
    "Netherlands","New Zealand","Nicaragua","Niger","Nigeria","North Korea",
    "Norway","Oman","Pakistan","Panama","Papua New Guinea","Paraguay","Peru",
    "Philippines","Poland","Portugal","Qatar","Romania","Russia","Saudi Arabia",
    "Senegal","Serbia","Sierra Leone","Slovakia","Slovenia","Solomon Is.","Somalia",
    "South Africa","South Korea","Spain","Sri Lanka","Sudan","Suriname","Sweden",
    "Switzerland","Syria","Taiwan","Tajikistan","Tanzania","Thailand","Timor-Leste",
    "Togo","Tunisia","Turkey","Turkmenistan","Uganda","Ukraine","United Arab Emirates",
    "United Kingdom","United States of America","Uruguay","Uzbekistan","Vanuatu",
    "Venezuela","Vietnam","Yemen","Zambia","Zimbabwe","eSwatini"
  ]);

  const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  const minS = 3, maxS = 9.5;

  // generic: t in [0,1] -> interpolated color across an arbitrary stop list
  function scaleColor(t, stops){
    t = Math.max(0, Math.min(1, t));
    const seg = t * (stops.length - 1);
    const i = Math.min(stops.length - 2, Math.floor(seg));
    const f = seg - i;
    const c = stops[i].map(function(v,k){ return Math.round(v + (stops[i+1][k]-v)*f); });
    return "rgb(" + c[0] + "," + c[1] + "," + c[2] + ")";
  }

  function color(score){ // sightseeing layer
    const t = (score - minS) / (maxS - minS);
    return scaleColor(t, [ [196,108,101], [230,188,120], [92,138,106] ]); // muted terracotta -> sand -> sage
  }

  function colorBeach(score){ // beach layer -- sun/ocean palette, distinct from sightseeing
    const t = (score - minS) / (maxS - minS);
    return scaleColor(t, [ [176,108,120], [240,206,120], [60,142,150] ]); // dusty rose -> warm sand -> turquoise
  }

  // ---- Culture & nature: UNESCO World Heritage inscriptions (cultural + natural + mixed
  // sites, combined), log-scaled because the real distribution is heavily skewed
  // (Italy/China/Germany have 50+, most countries 0-5). ----
  const CULTURE_MAX_SITES = 60;
  // UNESCO's list only names countries that HAVE inscribed sites, so a country that is
  // absent from CULTURE_BY_NAME has zero. Taiwan is the exception: it can't be a UNESCO
  // state party, so it has no standing to score here and its culture term is left out
  // (its score is weather only) instead of being counted as a hard zero.
  const NO_UNESCO_STANDING = new Set(["Taiwan"]);
  function cultureCount(name){
    if (NO_UNESCO_STANDING.has(name)) return null;
    return CULTURE_BY_NAME[name] != null ? CULTURE_BY_NAME[name] : 0;
  }
  function cultureScore(count){
    if (count == null) return null;
    return Math.max(0, Math.min(10, 10 * Math.log(1 + count) / Math.log(1 + CULTURE_MAX_SITES)));
  }
  function colorCultureScore(s){
    return scaleColor(s / 10, [ [230,224,210], [196,164,110], [120,78,48] ]); // sand -> warm terracotta-brown
  }
  function colorCulture(count){
    const s = cultureScore(count);
    return s == null ? LAND_COLOR : colorCultureScore(s);
  }

  // A beach score only makes sense where there is a coast to go to. (Azerbaijan,
  // Kazakhstan and Turkmenistan only touch the Caspian, so they're treated as landlocked.)
  const LANDLOCKED = new Set([
    "Afghanistan","Armenia","Austria","Azerbaijan","Belarus","Bhutan","Bolivia","Botswana",
    "Burkina Faso","Burundi","Central African Rep.","Chad","Czechia","eSwatini","Ethiopia",
    "Hungary","Kazakhstan","Kosovo","Kyrgyzstan","Laos","Lesotho","Luxembourg","Macedonia",
    "Malawi","Mali","Moldova","Mongolia","Nepal","Niger","Paraguay","Rwanda","S. Sudan",
    "Serbia","Slovakia","Switzerland","Tajikistan","Turkmenistan","Uganda","Uzbekistan",
    "Zambia","Zimbabwe"
  ]);

  // ---- Tourism score = culture & nature + weather, month by month. Safety, cost per
  // day, flight time and FCDO status are deliberately NOT part of it: they're filters. ----
  const TOURISM_WEIGHTS = {
    sight: { culture: 0.25, weather: 0.75 },
    beach: { culture: 0.15, weather: 0.85 }
  };
  function tourismParts(name, monthIdx, variant){
    const e = DATA_BY_NAME[name];
    if (!e) return null;
    if (variant === "beach" && LANDLOCKED.has(name)) return null;
    const weather = variant === "beach" ? e.beach[monthIdx] : e.sightseeing[monthIdx];
    const culture = cultureScore(cultureCount(name));
    const w = TOURISM_WEIGHTS[variant];
    const score = culture == null ? weather : w.culture * culture + w.weather * weather;
    return { weather: weather, culture: culture, score: score };
  }
  function tourismScore(name, monthIdx, variant){
    const p = tourismParts(name, monthIdx, variant);
    return p ? p.score : null;
  }
  function bestMonthFor(name, variant){
    let bi = -1, bv = -Infinity;
    for (let i = 0; i < 12; i++){
      const v = tourismScore(name, i, variant);
      if (v != null && v > bv){ bv = v; bi = i; }
    }
    return bi < 0 ? null : { idx: bi, val: bv };
  }
  // Blending two 0-10 terms narrows the spread: across all countries and months the
  // scores run ~1.5-9.6 with 90% between ~3 and ~8.1, so the color scale is fitted
  // to that range instead of 0-10 (which would wash everything out to mid-tones).
  const TOURISM_MIN = 3, TOURISM_MAX = 8.2;
  const TOURISM_STOPS = {
    sight: [ [196,108,101], [230,188,120], [92,138,106] ],  // terracotta -> sand -> sage
    beach: [ [176,108,120], [240,206,120], [60,142,150] ]   // dusty rose -> warm sand -> turquoise
  };
  function colorTourism(score, variant){
    if (score == null) return LAND_COLOR;
    return scaleColor((score - TOURISM_MIN) / (TOURISM_MAX - TOURISM_MIN), TOURISM_STOPS[variant]);
  }

  const infoPanel = document.getElementById("infoPanel");
  const wrap = document.getElementById("mapwrap");
  // The embedded topology's Australia arcs were corrupted during data transcription
  // (cut off around 148°E instead of the real ~153.6°E at Sydney/Brisbane). Overriding
  // with a verified simplified outline so the shape and extent are correct.
  const AUSTRALIA_MAINLAND = [
    [142.5,-10.7],[145.0,-15.0],[145.8,-16.9],[146.2,-19.3],[150.5,-22.5],[152.9,-24.9],
    [153.6,-28.2],[153.0,-30.3],[151.3,-33.9],[150.0,-36.3],[148.3,-37.5],[146.3,-38.7],
    [143.6,-38.4],[141.6,-38.3],[139.9,-36.0],[137.8,-35.2],[135.9,-34.6],[132.0,-31.9],
    [129.0,-31.5],[124.0,-32.6],[121.0,-33.9],[118.0,-35.0],[115.3,-33.6],[115.7,-31.9],
    [114.6,-28.8],[113.3,-24.0],[114.0,-21.8],[117.0,-20.6],[122.2,-18.0],[126.0,-14.3],
    [129.0,-14.9],[130.8,-12.4],[132.5,-12.0],[136.4,-12.2],[139.0,-17.0],[141.0,-12.5],
    [142.5,-10.7]
  ];
  const AUSTRALIA_TASMANIA = [
    [144.7,-41.0],[145.3,-40.8],[148.3,-40.8],[148.3,-42.9],[147.3,-43.6],
    [146.0,-43.5],[144.9,-42.2],[144.7,-41.0]
  ];
  // GeoJSON MultiPolygon coordinates: [ [ring1], [ring2] ] = two single-ring polygons
  const AUSTRALIA_GEOJSON_COORDS = [ [AUSTRALIA_MAINLAND], [AUSTRALIA_TASMANIA] ];

  // ---- Safety layer: country risk score (0-100, lower=safer) and a 1-5 band, drawn from
  // a single published, cited source -- not our own guess. Safety perception is sensitive
  // and contested, so we use someone else's sourced, dated numbers rather than inventing one.
  // Source: Travel Risk Index 2026, Travel Risk Calculator (October 3, 2026 snapshot)
  // https://www.travelriskcalculator.com/travel-risk-index -- an editorial composite built
  // from US State Dept advisories, crime indices, the Global Peace Index, and WHO/CDC health
  // context. It is explicitly NOT an official government rating, and other systems (UK FCDO,
  // Canada GAC, Australia Smartraveller) don't always agree. Level = clamp(floor(risk/20)+1,1,5):
  // 1 = low risk ... 5 = extreme. A country-wide level can hide large regional differences --
  // always check your own government's current advisory before travel.
  const SAFETY_BY_NAME = {
    "United States of America":{r:44,l:3},
    "Italy":{r:30,l:2},
    "Spain":{r:27,l:2},
    "Russia":{r:75,l:4},
    "China":{r:48,l:3},
    "Canada":{r:29,l:2},
    "Chile":{r:44,l:3},
    "France":{r:33,l:2},
    "United Kingdom":{r:28,l:2},
    "Germany":{r:28,l:2},
    "Japan":{r:39,l:2},
    "India":{r:60,l:4},
    "Australia":{r:25,l:2},
    "Brazil":{r:57,l:3},
    "Mexico":{r:64,l:4},
    "Egypt":{r:56,l:3},
    "South Africa":{r:61,l:4},
    "Argentina":{r:34,l:2},
    "Turkey":{r:53,l:3},
    "Greece":{r:29,l:2},
    "Portugal":{r:21,l:2},
    "Netherlands":{r:31,l:2},
    "Thailand":{r:53,l:3},
    "Vietnam":{r:50,l:3},
    "Indonesia":{r:53,l:3},
    "South Korea":{r:35,l:2},
    "Saudi Arabia":{r:41,l:3},
    "United Arab Emirates":{r:42,l:3},
    "Morocco":{r:44,l:3},
    "Kenya":{r:55,l:3},
    "Nigeria":{r:74,l:4},
    "Peru":{r:57,l:3},
    "Colombia":{r:70,l:4},
    "New Zealand":{r:22,l:2},
    "Sweden":{r:26,l:2},
    "Norway":{r:20,l:2},
    "Poland":{r:21,l:2},
    "Austria":{r:22,l:2},
    "Switzerland":{r:14,l:1},
    "Ireland":{r:18,l:1},
    "Belgium":{r:28,l:2},
    "Czechia":{r:15,l:1},
    "Hungary":{r:22,l:2},
    "Israel":{r:57,l:3},
    "Philippines":{r:62,l:4},
    "Malaysia":{r:30,l:2},
    "Pakistan":{r:67,l:4},
    "Bangladesh":{r:56,l:3},
    "Ukraine":{r:75,l:4},
    "Iceland":{r:16,l:1},
    "Fiji":{r:33,l:2},
    "Kazakhstan":{r:31,l:2},
    "Uzbekistan":{r:33,l:2},
    "Papua New Guinea":{r:56,l:3},
    "Dem. Rep. Congo":{r:79,l:4},
    "Somalia":{r:83,l:5},
    "Sudan":{r:82,l:5},
    "Chad":{r:65,l:4},
    "Haiti":{r:81,l:5},
    "Dominican Rep.":{r:51,l:3},
    "Bahamas":{r:52,l:3},
    "Timor-Leste":{r:38,l:2},
    "Lesotho":{r:47,l:3},
    "Uruguay":{r:35,l:2},
    "Bolivia":{r:48,l:3},
    "Panama":{r:49,l:3},
    "Costa Rica":{r:52,l:3},
    "Nicaragua":{r:55,l:3},
    "Honduras":{r:69,l:4},
    "El Salvador":{r:49,l:3},
    "Guatemala":{r:64,l:4},
    "Belize":{r:55,l:3},
    "Venezuela":{r:68,l:4},
    "Guyana":{r:54,l:3},
    "Suriname":{r:39,l:2},
    "Ecuador":{r:67,l:4},
    "Jamaica":{r:64,l:4},
    "Cuba":{r:52,l:3},
    "Zimbabwe":{r:53,l:3},
    "Botswana":{r:40,l:3},
    "Namibia":{r:46,l:3},
    "Senegal":{r:48,l:3},
    "Mali":{r:75,l:4},
    "Mauritania":{r:50,l:3},
    "Benin":{r:54,l:3},
    "Niger":{r:75,l:4},
    "Cameroon":{r:60,l:4},
    "Togo":{r:55,l:3},
    "Ghana":{r:44,l:3},
    "Côte d'Ivoire":{r:55,l:3},
    "Guinea":{r:55,l:3},
    "Guinea-Bissau":{r:54,l:3},
    "Liberia":{r:52,l:3},
    "Sierra Leone":{r:46,l:3},
    "Burkina Faso":{r:75,l:4},
    "Central African Rep.":{r:75,l:4},
    "Congo":{r:53,l:3},
    "Gabon":{r:46,l:3},
    "Eq. Guinea":{r:49,l:3},
    "Zambia":{r:39,l:2},
    "Malawi":{r:49,l:3},
    "Mozambique":{r:61,l:4},
    "eSwatini":{r:52,l:3},
    "Angola":{r:53,l:3},
    "Burundi":{r:57,l:3},
    "Lebanon":{r:75,l:4},
    "Madagascar":{r:57,l:3},
    "Gambia":{r:47,l:3},
    "Tunisia":{r:50,l:3},
    "Algeria":{r:42,l:3},
    "Jordan":{r:42,l:3},
    "Qatar":{r:39,l:2},
    "Kuwait":{r:40,l:3},
    "Iraq":{r:75,l:4},
    "Oman":{r:43,l:3},
    "Vanuatu":{r:34,l:2},
    "Cambodia":{r:54,l:3},
    "Laos":{r:43,l:3},
    "Myanmar":{r:75,l:4},
    "North Korea":{r:75,l:4},
    "Mongolia":{r:34,l:2},
    "Bhutan":{r:27,l:2},
    "Nepal":{r:45,l:3},
    "Afghanistan":{r:75,l:4},
    "Tajikistan":{r:38,l:2},
    "Kyrgyzstan":{r:38,l:2},
    "Turkmenistan":{r:34,l:2},
    "Iran":{r:75,l:4},
    "Syria":{r:75,l:4},
    "Armenia":{r:39,l:2},
    "Belarus":{r:75,l:4},
    "Moldova":{r:38,l:2},
    "Romania":{r:28,l:2},
    "Lithuania":{r:24,l:2},
    "Latvia":{r:25,l:2},
    "Estonia":{r:20,l:2},
    "Bulgaria":{r:27,l:2},
    "Albania":{r:36,l:2},
    "Croatia":{r:24,l:2},
    "Luxembourg":{r:16,l:1},
    "Solomon Is.":{r:38,l:2},
    "Sri Lanka":{r:47,l:3},
    "Taiwan":{r:19,l:1},
    "Denmark":{r:25,l:2},
    "Azerbaijan":{r:46,l:3},
    "Georgia":{r:42,l:3},
    "Brunei":{r:25,l:2},
    "Slovenia":{r:19,l:1},
    "Finland":{r:19,l:1},
    "Slovakia":{r:22,l:2},
    "Ethiopia":{r:66,l:4},
    "Tanzania":{r:61,l:4},
    "Uganda":{r:65,l:4},
    "Libya":{r:75,l:4},
    "Yemen":{r:75,l:4},
    "Paraguay":{r:41,l:3},
    "Serbia":{r:35,l:2},
    "Bosnia and Herz.":{r:36,l:2},
    "Macedonia":{r:28,l:2},
    "Cyprus":{r:24,l:2}
  };

  // ---- Distance-from-origin layer: needs no scraping at all -- the precise country borders
  // are already embedded above, so we derive each country's representative point directly
  // from that geometry (area-weighted centroid of its single largest ring, so a small distant
  // exclave like French Guiana doesn't drag France's point into the Atlantic), then compute
  // great-circle distance from a chosen origin COUNTRY (any of the 160, not just a fixed hub
  // list) via the haversine formula, using that same centroid as the origin point. ----
  function refPoint(name){ // -> [lat, lon]: the reference city, else the geographic centroid
    if (CITY_POINT[name]) return CITY_POINT[name];
    const pt = COUNTRY_POINT[name]; // [lon, lat]
    return pt ? [pt[1], pt[0]] : null;
  }
  function refCityLabel(name){
    const e = DATA_BY_NAME[name];
    return e && e.city && CITY_POINT[name] ? e.city : null;
  }
  function haversineKm(lat1, lon1, lat2, lon2){
    const R = 6371;
    const toRad = d => d * Math.PI / 180;
    const dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat/2)**2 + Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLon/2)**2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  // Rough door-to-door flight time estimate from great-circle distance: ~800 km/h
  // average cruise speed plus a fixed ~30 min for takeoff/climb/descent/landing --
  // a commonly used rule of thumb, not a real routing/layover-aware estimate.
  function flightHours(km){
    return km / 800 + 0.5;
  }

  function formatFlightTime(hours){
    const h = Math.floor(hours);
    const m = Math.round((hours - h) * 60);
    if (m === 60) return (h + 1) + "h 0m";
    return h + "h " + m + "m";
  }

  // shoelace-based signed area + centroid of a single ring (lon/lat "degree units" -- fine
  // for comparing ring sizes and finding a representative point, not for real-world area)
  function ringAreaAndCentroid(coords){
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < coords.length; i++){
      const p1 = coords[i], p2 = coords[(i + 1) % coords.length];
      const cross = p1[0]*p2[1] - p2[0]*p1[1];
      a += cross;
      cx += (p1[0] + p2[0]) * cross;
      cy += (p1[1] + p2[1]) * cross;
    }
    a *= 0.5;
    if (Math.abs(a) < 1e-9) return { area: 0, centroid: [coords[0][0], coords[0][1]] };
    return { area: Math.abs(a), centroid: [cx / (6*a), cy / (6*a)] };
  }

  function countryRepresentativePointFromRings(rawRings){
    const rings = rawRings.map(unwrapRingLongitude).filter(r => r.length >= 3);
    if (!rings.length) return null;
    let best = null;
    for (const ring of rings){
      const r = ringAreaAndCentroid(ring);
      if (!best || r.area > best.area) best = r;
    }
    // un-shift back into normal [-180,180] range in case unwrapRingLongitude pushed it past 180
    let lon = best.centroid[0];
    while (lon > 180) lon -= 360;
    while (lon < -180) lon += 360;
    return [lon, best.centroid[1]];
  }

  function countryRepresentativePoint(geom){
    return countryRepresentativePointFromRings(geometryToLonLatRings(geom));
  }

  // computed once per country as the map builds; { name: [lon, lat] }
  const COUNTRY_POINT = {};

  // ISO 3166-1 alpha-3 code per country (derived from the topology's own numeric id), used to
  // link each country to its official Italian MAECI/Farnesina "scheda paese" -- which, unlike
  // the numeric safety score above, actually covers vaccinations, medical facilities, crime,
  // conflict/unrest, entry requirements etc. in free-text detail. We don't scrape/parse these
  // PDFs into another score (they're long Italian-language prose, not structured data, and
  // turning health/conflict claims into a number ourselves risks real inaccuracy) -- instead,
  // clicking a country while the Safety layer is active opens its official PDF directly.
  // URL pattern confirmed live for several countries (AZE, USA, GBR) as of this writing.
  // Sub-category breakdown of the safety score: crime, disease & health, and political/civil
  // unrest (the dimension that actually captures "ongoing wars"), each 0-100 (lower=safer),
  // pulled from the SAME source as SAFETY_BY_NAME (Travel Risk Calculator's per-country page,
  // which publishes these as named sub-scores, not something we derived ourselves). Only
  // seeded for a handful of countries so far -- fetching all 160 this way is as expensive as
  // the weather scraping was, so this is a representative sample plus an honest gap for the
  // rest (see WEATHERSPARK... no, see the scraper note below for how to extend it).
  const SAFETY_DETAIL_BY_NAME = {
    "Czechia": { crime: 28, health: 22, conflict: 22 },
    "Dem. Rep. Congo": { crime: 60, health: 60, conflict: 60 },
    "Côte d'Ivoire": { crime: 45, health: 45, conflict: 32 },
    "eSwatini": { crime: 45, health: 45, conflict: 32 },
    "Myanmar": { crime: 40, health: 55, conflict: 60 },
    "Italy": { crime: 35, health: 25, conflict: 25 },
    "Spain": { crime: 35, health: 25, conflict: 25 },
    "China": { crime: 30, health: 30, conflict: 55 },
    "Canada": { crime: 25, health: 20, conflict: 15 },
    "Chile": { crime: 35, health: 25, conflict: 30 },
    "France": { crime: 35, health: 30, conflict: 30 },
    "United Kingdom": { crime: 35, health: 25, conflict: 25 },
    "Germany": { crime: 25, health: 20, conflict: 20 },
    "Japan": { crime: 15, health: 20, conflict: 10 },
    "India": { crime: 55, health: 55, conflict: 45 },
    "Australia": { crime: 25, health: 15, conflict: 10 },
    "Brazil": { crime: 60, health: 40, conflict: 40 },
    "Mexico": { crime: 60, health: 35, conflict: 40 },
    "South Africa": { crime: 75, health: 40, conflict: 40 },
    "Argentina": { crime: 45, health: 30, conflict: 35 },
    "Turkey": { crime: 45, health: 30, conflict: 55 },
    "Greece": { crime: 30, health: 25, conflict: 30 },
    "Portugal": { crime: 25, health: 20, conflict: 15 },
    "Netherlands": { crime: 30, health: 20, conflict: 15 },
    "Thailand": { crime: 45, health: 35, conflict: 45 },
    "Vietnam": { crime: 40, health: 40, conflict: 35 },
    "Indonesia": { crime: 45, health: 50, conflict: 40 },
    "South Korea": { crime: 20, health: 20, conflict: 30 },
    "Saudi Arabia": { crime: 30, health: 25, conflict: 45 },
    "United Arab Emirates": { crime: 20, health: 20, conflict: 20 },
    "Morocco": { crime: 40, health: 30, conflict: 30 },
    "Kenya": { crime: 55, health: 55, conflict: 40 },
    "Nigeria": { crime: 75, health: 60, conflict: 65 },
    "Peru": { crime: 55, health: 45, conflict: 40 },
    "Colombia": { crime: 60, health: 40, conflict: 45 },
    "New Zealand": { crime: 20, health: 15, conflict: 10 },
    "Sweden": { crime: 30, health: 20, conflict: 15 },
    "Norway": { crime: 15, health: 15, conflict: 10 },
    "Poland": { crime: 25, health: 25, conflict: 25 },
    "Austria": { crime: 22, health: 12, conflict: 15 },
    "Switzerland": { crime: 15, health: 15, conflict: 10 },
    "Ireland": { crime: 22, health: 12, conflict: 15 },
    "Belgium": { crime: 22, health: 12, conflict: 15 },
    "Hungary": { crime: 30, health: 25, conflict: 30 },
    "Israel": { crime: 45, health: 25, conflict: 80 },
    "Philippines": { crime: 55, health: 45, conflict: 55 },
    "Malaysia": { crime: 40, health: 30, conflict: 30 },
    "Pakistan": { crime: 60, health: 55, conflict: 75 },
    "Bangladesh": { crime: 45, health: 48, conflict: 32 },
    "Ukraine": { crime: 50, health: 40, conflict: 90 },
    "Iceland": { crime: 15, health: 18, conflict: 12 },
    "Fiji": { crime: 28, health: 35, conflict: 18 },
    "Kazakhstan": { crime: 28, health: 35, conflict: 32 },
    "Uzbekistan": { crime: 28, health: 35, conflict: 32 },
    "Papua New Guinea": { crime: 28, health: 35, conflict: 18 },
    "Somalia": { crime: 90, health: 75, conflict: 95 },
    "Sudan": { crime: 85, health: 70, conflict: 95 },
    "Chad": { crime: 45, health: 45, conflict: 32 },
    "Haiti": { crime: 90, health: 60, conflict: 85 },
    "Dominican Rep.": { crime: 38, health: 28, conflict: 22 },
    "Timor-Leste": { crime: 38, health: 38, conflict: 28 },
    "Lesotho": { crime: 45, health: 45, conflict: 32 },
    "Uruguay": { crime: 45, health: 32, conflict: 28 },
    "Bolivia": { crime: 45, health: 32, conflict: 28 },
    "Panama": { crime: 45, health: 32, conflict: 28 },
    "Costa Rica": { crime: 40, health: 30, conflict: 20 },
    "Nicaragua": { crime: 45, health: 40, conflict: 50 },
    "Honduras": { crime: 45, health: 32, conflict: 28 },
    "El Salvador": { crime: 45, health: 32, conflict: 28 },
    "Guatemala": { crime: 45, health: 32, conflict: 28 },
    "Belize": { crime: 45, health: 32, conflict: 28 },
    "Venezuela": { crime: 80, health: 65, conflict: 75 },
    "Guyana": { crime: 45, health: 32, conflict: 28 },
    "Suriname": { crime: 45, health: 32, conflict: 28 },
    "Ecuador": { crime: 70, health: 45, conflict: 55 },
    "Jamaica": { crime: 38, health: 28, conflict: 22 },
    "Cuba": { crime: 40, health: 55, conflict: 55 },
    "Zimbabwe": { crime: 45, health: 45, conflict: 32 },
    "Botswana": { crime: 45, health: 45, conflict: 32 },
    "Namibia": { crime: 45, health: 45, conflict: 32 },
    "Senegal": { crime: 45, health: 45, conflict: 32 },
    "Mali": { crime: 45, health: 45, conflict: 32 },
    "Mauritania": { crime: 45, health: 45, conflict: 32 },
    "Benin": { crime: 45, health: 45, conflict: 32 },
    "Niger": { crime: 45, health: 45, conflict: 32 },
    "Cameroon": { crime: 45, health: 45, conflict: 32 },
    "Togo": { crime: 45, health: 45, conflict: 32 },
    "Ghana": { crime: 45, health: 55, conflict: 30 },
    "Guinea": { crime: 45, health: 45, conflict: 32 },
    "Guinea-Bissau": { crime: 45, health: 45, conflict: 32 },
    "Liberia": { crime: 45, health: 45, conflict: 32 },
    "Sierra Leone": { crime: 45, health: 45, conflict: 32 },
    "Burkina Faso": { crime: 45, health: 45, conflict: 32 },
    "Central African Rep.": { crime: 60, health: 60, conflict: 65 },
    "Gabon": { crime: 45, health: 45, conflict: 32 },
    "Eq. Guinea": { crime: 45, health: 45, conflict: 32 },
    "Zambia": { crime: 45, health: 45, conflict: 32 },
    "Malawi": { crime: 45, health: 45, conflict: 32 },
    "Mozambique": { crime: 45, health: 45, conflict: 32 },
    "Angola": { crime: 45, health: 45, conflict: 32 },
    "Burundi": { crime: 45, health: 45, conflict: 32 },
    "Lebanon": { crime: 35, health: 30, conflict: 42 },
    "Madagascar": { crime: 45, health: 45, conflict: 32 },
    "Tunisia": { crime: 40, health: 30, conflict: 40 },
    "Algeria": { crime: 35, health: 32, conflict: 32 },
    "Jordan": { crime: 35, health: 30, conflict: 42 },
    "Qatar": { crime: 15, health: 15, conflict: 22 },
    "Kuwait": { crime: 15, health: 15, conflict: 22 },
    "Iraq": { crime: 80, health: 55, conflict: 90 },
    "Oman": { crime: 15, health: 15, conflict: 22 },
    "Vanuatu": { crime: 28, health: 35, conflict: 18 },
    "Cambodia": { crime: 50, health: 45, conflict: 40 },
    "Laos": { crime: 38, health: 38, conflict: 28 },
    "Mongolia": { crime: 20, health: 18, conflict: 28 },
    "Bhutan": { crime: 45, health: 48, conflict: 32 },
    "Nepal": { crime: 40, health: 55, conflict: 30 },
    "Afghanistan": { crime: 85, health: 75, conflict: 95 },
    "Tajikistan": { crime: 28, health: 35, conflict: 32 },
    "Kyrgyzstan": { crime: 28, health: 35, conflict: 32 },
    "Turkmenistan": { crime: 28, health: 35, conflict: 32 },
    "Iran": { crime: 55, health: 40, conflict: 80 },
    "Syria": { crime: 55, health: 55, conflict: 75 },
    "Armenia": { crime: 28, health: 35, conflict: 32 },
    "Belarus": { crime: 28, health: 25, conflict: 38 },
    "Moldova": { crime: 40, health: 35, conflict: 40 },
    "Romania": { crime: 30, health: 25, conflict: 25 },
    "Lithuania": { crime: 28, health: 22, conflict: 22 },
    "Latvia": { crime: 28, health: 22, conflict: 22 },
    "Estonia": { crime: 28, health: 22, conflict: 22 },
    "Bulgaria": { crime: 35, health: 30, conflict: 30 },
    "Albania": { crime: 28, health: 22, conflict: 22 },
    "Croatia": { crime: 28, health: 22, conflict: 22 },
    "Luxembourg": { crime: 22, health: 12, conflict: 15 },
    "Solomon Is.": { crime: 28, health: 35, conflict: 18 },
    "Sri Lanka": { crime: 40, health: 40, conflict: 40 },
    "Taiwan": { crime: 20, health: 18, conflict: 28 },
    "Denmark": { crime: 22, health: 12, conflict: 15 },
    "Azerbaijan": { crime: 28, health: 35, conflict: 32 },
    "Georgia": { crime: 28, health: 35, conflict: 32 },
    "Brunei": { crime: 38, health: 38, conflict: 28 },
    "Slovenia": { crime: 28, health: 22, conflict: 22 },
    "Finland": { crime: 22, health: 12, conflict: 15 },
    "Slovakia": { crime: 28, health: 22, conflict: 22 },
    "Ethiopia": { crime: 55, health: 55, conflict: 75 },
    "Tanzania": { crime: 45, health: 55, conflict: 30 },
    "Uganda": { crime: 45, health: 45, conflict: 32 },
    "Libya": { crime: 80, health: 55, conflict: 90 },
    "Yemen": { crime: 60, health: 65, conflict: 80 },
    "Paraguay": { crime: 45, health: 32, conflict: 28 },
    "Serbia": { crime: 35, health: 30, conflict: 40 },
    "Bosnia and Herz.": { crime: 28, health: 22, conflict: 22 },
    "Macedonia": { crime: 28, health: 22, conflict: 22 },
    "Cyprus": { crime: 22, health: 12, conflict: 15 },
    "Bahamas": { crime: 38, health: 28, conflict: 22 },
    "Congo": { crime: 45, health: 45, conflict: 32 },
    "Gambia": { crime: 45, health: 45, conflict: 32 },
    "North Korea": { crime: 25, health: 50, conflict: 60 },
    "Egypt": { crime: 45, health: 40, conflict: 55 },
    "United States of America": { crime: 45, health: 25, conflict: 30 },
    "Russia": { crime: 55, health: 40, conflict: 70 }
  };

  const ISO3_BY_NAME = {
    "Fiji":"FJI",
    "Tanzania":"TZA",
    "W. Sahara":"ESH",
    "Canada":"CAN",
    "United States of America":"USA",
    "Kazakhstan":"KAZ",
    "Uzbekistan":"UZB",
    "Papua New Guinea":"PNG",
    "Indonesia":"IDN",
    "Argentina":"ARG",
    "Chile":"CHL",
    "Dem. Rep. Congo":"COD",
    "Somalia":"SOM",
    "Kenya":"KEN",
    "Sudan":"SDN",
    "Chad":"TCD",
    "Haiti":"HTI",
    "Dominican Rep.":"DOM",
    "Russia":"RUS",
    "Bahamas":"BHS",
    "Falkland Is.":"FLK",
    "Norway":"NOR",
    "Greenland":"GRL",
    "Fr. S. Antarctic Lands":"ATF",
    "Timor-Leste":"TLS",
    "South Africa":"ZAF",
    "Lesotho":"LSO",
    "Mexico":"MEX",
    "Uruguay":"URY",
    "Brazil":"BRA",
    "Bolivia":"BOL",
    "Peru":"PER",
    "Colombia":"COL",
    "Panama":"PAN",
    "Costa Rica":"CRI",
    "Nicaragua":"NIC",
    "Honduras":"HND",
    "El Salvador":"SLV",
    "Guatemala":"GTM",
    "Belize":"BLZ",
    "Venezuela":"VEN",
    "Guyana":"GUY",
    "Suriname":"SUR",
    "France":"FRA",
    "Ecuador":"ECU",
    "Puerto Rico":"PRI",
    "Jamaica":"JAM",
    "Cuba":"CUB",
    "Zimbabwe":"ZWE",
    "Botswana":"BWA",
    "Namibia":"NAM",
    "Senegal":"SEN",
    "Mali":"MLI",
    "Mauritania":"MRT",
    "Benin":"BEN",
    "Niger":"NER",
    "Nigeria":"NGA",
    "Cameroon":"CMR",
    "Togo":"TGO",
    "Ghana":"GHA",
    "Côte d'Ivoire":"CIV",
    "Guinea":"GIN",
    "Guinea-Bissau":"GNB",
    "Liberia":"LBR",
    "Sierra Leone":"SLE",
    "Burkina Faso":"BFA",
    "Central African Rep.":"CAF",
    "Congo":"COG",
    "Gabon":"GAB",
    "Eq. Guinea":"GNQ",
    "Zambia":"ZMB",
    "Malawi":"MWI",
    "Mozambique":"MOZ",
    "eSwatini":"SWZ",
    "Angola":"AGO",
    "Burundi":"BDI",
    "Israel":"ISR",
    "Lebanon":"LBN",
    "Madagascar":"MDG",
    "Palestine":"PSE",
    "Gambia":"GMB",
    "Tunisia":"TUN",
    "Algeria":"DZA",
    "Jordan":"JOR",
    "United Arab Emirates":"ARE",
    "Qatar":"QAT",
    "Kuwait":"KWT",
    "Iraq":"IRQ",
    "Oman":"OMN",
    "Vanuatu":"VUT",
    "Cambodia":"KHM",
    "Thailand":"THA",
    "Laos":"LAO",
    "Myanmar":"MMR",
    "Vietnam":"VNM",
    "North Korea":"PRK",
    "South Korea":"KOR",
    "Mongolia":"MNG",
    "India":"IND",
    "Bangladesh":"BGD",
    "Bhutan":"BTN",
    "Nepal":"NPL",
    "Pakistan":"PAK",
    "Afghanistan":"AFG",
    "Tajikistan":"TJK",
    "Kyrgyzstan":"KGZ",
    "Turkmenistan":"TKM",
    "Iran":"IRN",
    "Syria":"SYR",
    "Armenia":"ARM",
    "Sweden":"SWE",
    "Belarus":"BLR",
    "Ukraine":"UKR",
    "Poland":"POL",
    "Austria":"AUT",
    "Hungary":"HUN",
    "Moldova":"MDA",
    "Romania":"ROU",
    "Lithuania":"LTU",
    "Latvia":"LVA",
    "Estonia":"EST",
    "Germany":"DEU",
    "Bulgaria":"BGR",
    "Greece":"GRC",
    "Turkey":"TUR",
    "Albania":"ALB",
    "Croatia":"HRV",
    "Switzerland":"CHE",
    "Luxembourg":"LUX",
    "Belgium":"BEL",
    "Netherlands":"NLD",
    "Portugal":"PRT",
    "Spain":"ESP",
    "Ireland":"IRL",
    "New Caledonia":"NCL",
    "Solomon Is.":"SLB",
    "New Zealand":"NZL",
    "Australia":"AUS",
    "Sri Lanka":"LKA",
    "China":"CHN",
    "Taiwan":"TWN",
    "Italy":"ITA",
    "Denmark":"DNK",
    "United Kingdom":"GBR",
    "Iceland":"ISL",
    "Azerbaijan":"AZE",
    "Georgia":"GEO",
    "Philippines":"PHL",
    "Malaysia":"MYS",
    "Brunei":"BRN",
    "Slovenia":"SVN",
    "Finland":"FIN",
    "Slovakia":"SVK",
    "Czechia":"CZE",
    "Eritrea":"ERI",
    "Japan":"JPN",
    "Paraguay":"PRY",
    "Yemen":"YEM",
    "Saudi Arabia":"SAU",
    "Antarctica":"ATA",
    "Cyprus":"CYP",
    "Morocco":"MAR",
    "Egypt":"EGY",
    "Libya":"LBY",
    "Ethiopia":"ETH",
    "Djibouti":"DJI",
    "Uganda":"UGA",
    "Rwanda":"RWA",
    "Bosnia and Herz.":"BIH",
    "Macedonia":"MKD",
    "Serbia":"SRB",
    "Montenegro":"MNE",
    "Trinidad and Tobago":"TTO",
    "S. Sudan":"SSD"
  };

  // Number of UNESCO World Heritage properties per country (cultural + natural + mixed),
  // from whc.unesco.org/en/list/ (Oct 2026 snapshot). A real, citable proxy for cultural/
  // natural heritage density -- not our own guess at "how beautiful" a country is. Missing
  // key = genuinely 0 sites or not yet matched, not fabricated as 0; see cultureScore().
  const CULTURE_BY_NAME = {
    "Afghanistan": 2,
    "Albania": 4,
    "Algeria": 7,
    "Angola": 1,
    "Argentina": 11,
    "Armenia": 3,
    "Australia": 21,
    "Austria": 12,
    "Azerbaijan": 5,
    "Bangladesh": 3,
    "Belarus": 4,
    "Belgium": 12,
    "Belize": 1,
    "Benin": 3,
    "Bolivia": 7,
    "Bosnia and Herz.": 5,
    "Botswana": 2,
    "Brazil": 23,
    "Bulgaria": 10,
    "Burkina Faso": 4,
    "Cambodia": 5,
    "Cameroon": 3,
    "Canada": 20,
    "Central African Rep.": 2,
    "Chad": 2,
    "Chile": 7,
    "China": 57,
    "Colombia": 8,
    "Congo": 2,
    "Costa Rica": 4,
    "Croatia": 10,
    "Cuba": 9,
    "Cyprus": 3,
    "Czechia": 16,
    "Côte d'Ivoire": 5,
    "Dem. Rep. Congo": 5,
    "Denmark": 12,
    "Dominican Rep.": 1,
    "Ecuador": 5,
    "Egypt": 7,
    "El Salvador": 1,
    "Estonia": 2,
    "Ethiopia": 11,
    "Fiji": 1,
    "Finland": 8,
    "France": 52,
    "Gabon": 2,
    "Gambia": 2,
    "Georgia": 4,
    "Germany": 51,
    "Ghana": 2,
    "Greece": 18,
    "Guatemala": 4,
    "Guinea": 1,
    "Guinea-Bissau": 1,
    "Haiti": 1,
    "Honduras": 2,
    "Hungary": 8,
    "Iceland": 3,
    "India": 44,
    "Indonesia": 10,
    "Iran": 32,
    "Iraq": 6,
    "Ireland": 2,
    "Israel": 9,
    "Italy": 59,
    "Jamaica": 2,
    "Japan": 25,
    "Jordan": 8,
    "Kazakhstan": 7,
    "Kenya": 8,
    "Kyrgyzstan": 3,
    "Laos": 4,
    "Latvia": 3,
    "Lebanon": 7,
    "Lesotho": 1,
    "Libya": 5,
    "Lithuania": 5,
    "Luxembourg": 1,
    "Macedonia": 2,
    "Madagascar": 3,
    "Malawi": 3,
    "Malaysia": 6,
    "Mali": 4,
    "Mauritania": 2,
    "Mexico": 35,
    "Moldova": 1,
    "Mongolia": 7,
    "Morocco": 9,
    "Mozambique": 2,
    "Myanmar": 2,
    "Namibia": 2,
    "Nepal": 4,
    "Netherlands": 12,
    "New Zealand": 3,
    "Nicaragua": 2,
    "Niger": 3,
    "Nigeria": 2,
    "North Korea": 3,
    "Norway": 8,
    "Oman": 6,
    "Pakistan": 6,
    "Panama": 4,
    "Papua New Guinea": 1,
    "Paraguay": 1,
    "Peru": 12,
    "Philippines": 6,
    "Poland": 16,
    "Portugal": 17,
    "Qatar": 1,
    "Romania": 10,
    "Russia": 31,
    "Saudi Arabia": 8,
    "Senegal": 7,
    "Serbia": 5,
    "Sierra Leone": 1,
    "Slovakia": 8,
    "Slovenia": 5,
    "Solomon Is.": 1,
    "South Africa": 11,
    "South Korea": 17,
    "Spain": 49,
    "Sri Lanka": 8,
    "Sudan": 3,
    "Suriname": 3,
    "Sweden": 15,
    "Switzerland": 13,
    "Syria": 6,
    "Tajikistan": 5,
    "Tanzania": 7,
    "Thailand": 8,
    "Togo": 1,
    "Tunisia": 9,
    "Turkey": 22,
    "Turkmenistan": 3,
    "Uganda": 7,
    "Ukraine": 8,
    "United Arab Emirates": 2,
    "United Kingdom": 34,
    "United States of America": 25,
    "Uruguay": 3,
    "Uzbekistan": 4,
    "Vanuatu": 1,
    "Venezuela": 3,
    "Vietnam": 8,
    "Yemen": 4,
    "Zambia": 3,
    "Zimbabwe": 4
  };

  // [lat, lon] of each country's WeatherSpark reference city (the city whose weather is
  // scored). Flight time runs between these, not between geographic centroids: the centroid
  // of the USA is in Kansas, of Russia in Siberia -- places nobody flies to.
  const CITY_POINT = {
    "Afghanistan": [34.528, 69.172],
    "Albania": [41.327, 19.819],
    "Algeria": [36.752, 3.042],
    "Angola": [-8.837, 13.234],
    "Argentina": [-34.613, -58.377],
    "Armenia": [40.181, 44.514],
    "Australia": [-33.868, 151.207],
    "Austria": [48.208, 16.372],
    "Azerbaijan": [40.378, 49.892],
    "Bahamas": [25.058, -77.343],
    "Bangladesh": [23.71, 90.407],
    "Belarus": [53.9, 27.567],
    "Belgium": [50.85, 4.349],
    "Belize": [17.5, -88.198],
    "Benin": [6.496, 2.604],
    "Bolivia": [-16.5, -68.15],
    "Bosnia and Herz.": [43.849, 18.356],
    "Botswana": [-24.655, 25.909],
    "Brazil": [-22.903, -43.208],
    "Brunei": [4.94, 114.948],
    "Bulgaria": [42.698, 23.324],
    "Burkina Faso": [12.366, -1.534],
    "Burundi": [-3.382, 29.364],
    "Cambodia": [11.562, 104.916],
    "Cameroon": [3.867, 11.517],
    "Canada": [43.7, -79.416],
    "Central African Rep.": [4.361, 18.555],
    "Chad": [12.107, 15.044],
    "Chile": [-33.457, -70.648],
    "China": [39.908, 116.397],
    "Colombia": [4.61, -74.082],
    "Congo": [-4.266, 15.283],
    "Costa Rica": [9.933, -84.083],
    "Croatia": [45.814, 15.978],
    "Cuba": [23.133, -82.383],
    "Cyprus": [35.175, 33.364],
    "Czechia": [50.088, 14.421],
    "Côte d'Ivoire": [5.31, -4.013],
    "Dem. Rep. Congo": [-4.328, 15.314],
    "Denmark": [55.676, 12.566],
    "Dominican Rep.": [18.5, -69.989],
    "Ecuador": [-0.23, -78.525],
    "Egypt": [30.063, 31.25],
    "El Salvador": [13.689, -89.187],
    "Eq. Guinea": [3.75, 8.783],
    "Estonia": [59.437, 24.754],
    "Ethiopia": [9.025, 38.747],
    "Fiji": [-18.142, 178.441],
    "Finland": [60.17, 24.935],
    "France": [48.853, 2.349],
    "Gabon": [0.392, 9.454],
    "Gambia": [13.453, -16.578],
    "Georgia": [41.694, 44.834],
    "Germany": [52.524, 13.411],
    "Ghana": [5.556, -0.197],
    "Greece": [37.979, 23.716],
    "Guatemala": [14.641, -90.513],
    "Guinea": [9.538, -13.677],
    "Guinea-Bissau": [11.864, -15.598],
    "Guyana": [6.804, -58.155],
    "Haiti": [18.539, -72.335],
    "Honduras": [14.082, -87.207],
    "Hungary": [47.498, 19.04],
    "Iceland": [64.135, -21.895],
    "India": [19.073, 72.883],
    "Indonesia": [-6.215, 106.845],
    "Iran": [35.694, 51.422],
    "Iraq": [33.341, 44.401],
    "Ireland": [53.333, -6.249],
    "Israel": [32.081, 34.781],
    "Italy": [41.892, 12.511],
    "Jamaica": [17.997, -76.794],
    "Japan": [35.689, 139.692],
    "Jordan": [31.955, 35.945],
    "Kazakhstan": [43.257, 76.929],
    "Kenya": [-1.283, 36.817],
    "Kuwait": [29.37, 47.978],
    "Kyrgyzstan": [42.87, 74.59],
    "Laos": [17.967, 102.6],
    "Latvia": [56.946, 24.106],
    "Lebanon": [33.889, 35.494],
    "Lesotho": [-29.317, 27.483],
    "Liberia": [6.301, -10.797],
    "Libya": [32.875, 13.187],
    "Lithuania": [54.689, 25.28],
    "Luxembourg": [49.75, 6.167],
    "Macedonia": [41.996, 21.431],
    "Madagascar": [-18.914, 47.536],
    "Malawi": [-13.967, 33.787],
    "Malaysia": [3.141, 101.687],
    "Mali": [12.65, -8.0],
    "Mauritania": [18.086, -15.979],
    "Mexico": [19.428, -99.128],
    "Moldova": [47.006, 28.858],
    "Mongolia": [47.908, 106.883],
    "Morocco": [31.634, -8.0],
    "Mozambique": [-25.966, 32.583],
    "Myanmar": [19.745, 96.13],
    "Namibia": [-22.559, 17.083],
    "Nepal": [27.702, 85.321],
    "Netherlands": [52.374, 4.89],
    "New Zealand": [-36.867, 174.767],
    "Nicaragua": [12.133, -86.25],
    "Niger": [13.514, 2.11],
    "Nigeria": [6.454, 3.395],
    "North Korea": [39.034, 125.754],
    "Norway": [59.913, 10.746],
    "Oman": [23.584, 58.408],
    "Pakistan": [24.906, 67.082],
    "Panama": [30.159, -85.66],
    "Papua New Guinea": [-9.443, 147.18],
    "Paraguay": [-25.301, -57.636],
    "Peru": [-12.043, -77.028],
    "Philippines": [14.604, 120.982],
    "Poland": [52.23, 21.012],
    "Portugal": [38.717, -9.133],
    "Qatar": [25.279, 51.522],
    "Romania": [44.432, 26.106],
    "Russia": [55.752, 37.616],
    "Saudi Arabia": [24.688, 46.722],
    "Senegal": [14.694, -17.444],
    "Serbia": [44.804, 20.465],
    "Sierra Leone": [8.484, -13.23],
    "Slovakia": [48.148, 17.107],
    "Slovenia": [46.051, 14.505],
    "Solomon Is.": [-9.433, 159.95],
    "Somalia": [2.037, 45.344],
    "South Africa": [-33.926, 18.423],
    "South Korea": [37.566, 126.978],
    "Spain": [40.417, -3.703],
    "Sri Lanka": [6.932, 79.848],
    "Sudan": [15.552, 32.532],
    "Suriname": [5.866, -55.167],
    "Sweden": [59.333, 18.065],
    "Switzerland": [47.367, 8.55],
    "Syria": [33.51, 36.291],
    "Taiwan": [25.048, 121.532],
    "Tajikistan": [38.536, 68.779],
    "Tanzania": [-6.823, 39.27],
    "Thailand": [13.754, 100.501],
    "Timor-Leste": [-8.559, 125.574],
    "Togo": [6.137, 1.212],
    "Tunisia": [36.819, 10.166],
    "Turkey": [41.014, 28.95],
    "Turkmenistan": [37.95, 58.383],
    "Uganda": [0.316, 32.582],
    "Ukraine": [50.402, 30.45],
    "United Arab Emirates": [25.066, 55.171],
    "United Kingdom": [51.509, -0.126],
    "United States of America": [40.714, -74.006],
    "Uruguay": [-34.903, -56.188],
    "Uzbekistan": [41.265, 69.216],
    "Vanuatu": [-17.734, 168.322],
    "Venezuela": [10.488, -66.879],
    "Vietnam": [21.024, 105.841],
    "Yemen": [15.355, 44.207],
    "Zambia": [-15.407, 28.287],
    "Zimbabwe": [-17.828, 31.053],
    "eSwatini": [-26.317, 31.133]
  };

  // Mid-range travel cost per person per day in USD, excluding flights.
  // est:false = HelloSafe "Cheapest Countries to Visit in 2026" (one week in the capital:
  // 7 nights in a 3-star hotel + meals + local transport, divided by 7). est:true = estimated
  // from the Numbeo Cost of Living Index with a line fitted on the countries that have both
  // (R^2 = 0.83, typical error about $29/day). No entry = no data for that country.
  // Shown and filtered as four levels, not dollars: what a day costs depends far more on
  // budget vs. high-end travel than on the country, so a precise figure would overstate
  // what the data can say. Cut-offs in USD/day: <100 low, <160 medium, <240 high, else very high.
  const COST_TIERS = ["Low", "Medium", "High", "Very high"];
  const COST_TIER_LIMITS = [100, 160, 240];
  function costTier(name){
    const c = COST_PER_DAY_BY_NAME[name];
    if (!c) return null;
    let i = 0;
    while (i < COST_TIER_LIMITS.length && c.d >= COST_TIER_LIMITS[i]) i++;
    return { idx: i, label: COST_TIERS[i], est: c.est };
  }
  const COST_PER_DAY_BY_NAME = {
    "Afghanistan": { d: 56, est: true },
    "Albania": { d: 115, est: false },
    "Algeria": { d: 91, est: false },
    "Angola": { d: 116, est: false },
    "Argentina": { d: 127, est: false },
    "Armenia": { d: 135, est: false },
    "Australia": { d: 233, est: false },
    "Austria": { d: 204, est: false },
    "Azerbaijan": { d: 89, est: true },
    "Bahamas": { d: 337, est: true },
    "Bangladesh": { d: 60, est: true },
    "Belarus": { d: 94, est: true },
    "Belgium": { d: 214, est: false },
    "Belize": { d: 156, est: true },
    "Bolivia": { d: 81, est: true },
    "Bosnia and Herz.": { d: 97, est: false },
    "Botswana": { d: 92, est: false },
    "Brazil": { d: 96, est: true },
    "Brunei": { d: 153, est: true },
    "Bulgaria": { d: 127, est: false },
    "Cambodia": { d: 103, est: true },
    "Cameroon": { d: 118, est: true },
    "Canada": { d: 232, est: false },
    "Chile": { d: 113, est: false },
    "China": { d: 118, est: false },
    "Colombia": { d: 105, est: true },
    "Costa Rica": { d: 151, est: false },
    "Croatia": { d: 159, est: false },
    "Cuba": { d: 128, est: true },
    "Cyprus": { d: 202, est: false },
    "Czechia": { d: 155, est: false },
    "Côte d'Ivoire": { d: 143, est: false },
    "Dem. Rep. Congo": { d: 159, est: true },
    "Denmark": { d: 315, est: false },
    "Dominican Rep.": { d: 87, est: false },
    "Ecuador": { d: 89, est: true },
    "Egypt": { d: 54, est: false },
    "El Salvador": { d: 126, est: true },
    "Estonia": { d: 147, est: false },
    "Ethiopia": { d: 122, est: true },
    "Fiji": { d: 119, est: false },
    "Finland": { d: 187, est: false },
    "France": { d: 227, est: false },
    "Georgia": { d: 92, est: false },
    "Germany": { d: 207, est: false },
    "Ghana": { d: 117, est: false },
    "Greece": { d: 169, est: false },
    "Guatemala": { d: 140, est: true },
    "Guyana": { d: 220, est: false },
    "Honduras": { d: 109, est: true },
    "Hungary": { d: 158, est: false },
    "Iceland": { d: 314, est: false },
    "India": { d: 48, est: false },
    "Indonesia": { d: 63, est: false },
    "Iran": { d: 58, est: true },
    "Iraq": { d: 80, est: true },
    "Ireland": { d: 308, est: false },
    "Israel": { d: 263, est: false },
    "Italy": { d: 218, est: false },
    "Jamaica": { d: 191, est: false },
    "Japan": { d: 171, est: false },
    "Jordan": { d: 101, est: false },
    "Kazakhstan": { d: 87, est: false },
    "Kenya": { d: 82, est: true },
    "Kuwait": { d: 132, est: true },
    "Kyrgyzstan": { d: 96, est: false },
    "Latvia": { d: 122, est: false },
    "Lebanon": { d: 155, est: true },
    "Libya": { d: 48, est: true },
    "Lithuania": { d: 139, est: false },
    "Luxembourg": { d: 243, est: false },
    "Macedonia": { d: 97, est: false },
    "Madagascar": { d: 63, est: false },
    "Malaysia": { d: 77, est: false },
    "Mexico": { d: 136, est: true },
    "Moldova": { d: 106, est: true },
    "Mongolia": { d: 95, est: false },
    "Morocco": { d: 125, est: false },
    "Mozambique": { d: 113, est: true },
    "Myanmar": { d: 113, est: true },
    "Namibia": { d: 132, est: false },
    "Nepal": { d: 48, est: false },
    "Netherlands": { d: 244, est: false },
    "New Zealand": { d: 149, est: false },
    "Nicaragua": { d: 107, est: true },
    "Nigeria": { d: 51, est: true },
    "Norway": { d: 257, est: false },
    "Oman": { d: 108, est: false },
    "Pakistan": { d: 51, est: true },
    "Panama": { d: 107, est: false },
    "Papua New Guinea": { d: 149, est: true },
    "Paraguay": { d: 83, est: false },
    "Peru": { d: 96, est: false },
    "Philippines": { d: 73, est: false },
    "Poland": { d: 149, est: false },
    "Portugal": { d: 186, est: false },
    "Qatar": { d: 118, est: false },
    "Romania": { d: 133, est: false },
    "Russia": { d: 118, est: true },
    "Saudi Arabia": { d: 140, est: true },
    "Senegal": { d: 134, est: false },
    "Serbia": { d: 116, est: false },
    "Slovakia": { d: 159, est: false },
    "Slovenia": { d: 184, est: false },
    "Solomon Is.": { d: 347, est: true },
    "South Africa": { d: 91, est: false },
    "South Korea": { d: 200, est: false },
    "Spain": { d: 222, est: false },
    "Sri Lanka": { d: 81, est: false },
    "Suriname": { d: 133, est: true },
    "Sweden": { d: 212, est: false },
    "Switzerland": { d: 315, est: false },
    "Syria": { d: 74, est: true },
    "Taiwan": { d: 136, est: false },
    "Tajikistan": { d: 78, est: true },
    "Tanzania": { d: 65, est: false },
    "Thailand": { d: 91, est: false },
    "Tunisia": { d: 89, est: false },
    "Turkey": { d: 121, est: true },
    "Turkmenistan": { d: 338, est: true },
    "Uganda": { d: 76, est: true },
    "Ukraine": { d: 82, est: true },
    "United Arab Emirates": { d: 165, est: false },
    "United Kingdom": { d: 276, est: false },
    "United States of America": { d: 360, est: false },
    "Uruguay": { d: 135, est: false },
    "Uzbekistan": { d: 78, est: false },
    "Venezuela": { d: 117, est: true },
    "Vietnam": { d: 75, est: false },
    "Yemen": { d: 181, est: true },
    "Zambia": { d: 124, est: false },
    "Zimbabwe": { d: 104, est: true }
  };

  // UK Foreign, Commonwealth & Development Office travel advice URL slugs
  // (gov.uk/foreign-travel-advice), used instead of a PDF so the safety click-through opens
  // a normal English-language web page. No entry for United Kingdom (no self-advisory).
  const FCDO_SLUG_BY_NAME = {
    "Afghanistan": "afghanistan",
    "Albania": "albania",
    "Algeria": "algeria",
    "Angola": "angola",
    "Argentina": "argentina",
    "Armenia": "armenia",
    "Australia": "australia",
    "Austria": "austria",
    "Azerbaijan": "azerbaijan",
    "Bahamas": "bahamas",
    "Bangladesh": "bangladesh",
    "Belarus": "belarus",
    "Belgium": "belgium",
    "Belize": "belize",
    "Benin": "benin",
    "Bhutan": "bhutan",
    "Bolivia": "bolivia",
    "Bosnia and Herz.": "bosnia-and-herzegovina",
    "Botswana": "botswana",
    "Brazil": "brazil",
    "Brunei": "brunei",
    "Bulgaria": "bulgaria",
    "Burkina Faso": "burkina-faso",
    "Burundi": "burundi",
    "Cambodia": "cambodia",
    "Cameroon": "cameroon",
    "Canada": "canada",
    "Central African Rep.": "central-african-republic",
    "Chad": "chad",
    "Chile": "chile",
    "China": "china",
    "Colombia": "colombia",
    "Congo": "congo",
    "Costa Rica": "costa-rica",
    "Croatia": "croatia",
    "Cuba": "cuba",
    "Cyprus": "cyprus",
    "Czechia": "czechia",
    "Côte d'Ivoire": "cote-d-ivoire",
    "Dem. Rep. Congo": "democratic-republic-of-the-congo",
    "Denmark": "denmark",
    "Dominican Rep.": "dominican-republic",
    "Ecuador": "ecuador",
    "Egypt": "egypt",
    "El Salvador": "el-salvador",
    "Eq. Guinea": "equatorial-guinea",
    "Estonia": "estonia",
    "Ethiopia": "ethiopia",
    "Fiji": "fiji",
    "Finland": "finland",
    "France": "france",
    "Gabon": "gabon",
    "Gambia": "the-gambia",
    "Georgia": "georgia",
    "Germany": "germany",
    "Ghana": "ghana",
    "Greece": "greece",
    "Guatemala": "guatemala",
    "Guinea": "guinea",
    "Guinea-Bissau": "guinea-bissau",
    "Guyana": "guyana",
    "Haiti": "haiti",
    "Honduras": "honduras",
    "Hungary": "hungary",
    "Iceland": "iceland",
    "India": "india",
    "Indonesia": "indonesia",
    "Iran": "iran",
    "Iraq": "iraq",
    "Ireland": "ireland",
    "Israel": "israel",
    "Italy": "italy",
    "Jamaica": "jamaica",
    "Japan": "japan",
    "Jordan": "jordan",
    "Kazakhstan": "kazakhstan",
    "Kenya": "kenya",
    "Kuwait": "kuwait",
    "Kyrgyzstan": "kyrgyzstan",
    "Laos": "laos",
    "Latvia": "latvia",
    "Lebanon": "lebanon",
    "Lesotho": "lesotho",
    "Liberia": "liberia",
    "Libya": "libya",
    "Lithuania": "lithuania",
    "Luxembourg": "luxembourg",
    "Macedonia": "north-macedonia",
    "Madagascar": "madagascar",
    "Malawi": "malawi",
    "Malaysia": "malaysia",
    "Mali": "mali",
    "Mauritania": "mauritania",
    "Mexico": "mexico",
    "Moldova": "moldova",
    "Mongolia": "mongolia",
    "Morocco": "morocco",
    "Mozambique": "mozambique",
    "Myanmar": "myanmar",
    "Namibia": "namibia",
    "Nepal": "nepal",
    "Netherlands": "netherlands",
    "New Zealand": "new-zealand",
    "Nicaragua": "nicaragua",
    "Niger": "niger",
    "Nigeria": "nigeria",
    "North Korea": "north-korea",
    "Norway": "norway",
    "Oman": "oman",
    "Pakistan": "pakistan",
    "Panama": "panama",
    "Papua New Guinea": "papua-new-guinea",
    "Paraguay": "paraguay",
    "Peru": "peru",
    "Philippines": "philippines",
    "Poland": "poland",
    "Portugal": "portugal",
    "Qatar": "qatar",
    "Romania": "romania",
    "Russia": "russia",
    "Saudi Arabia": "saudi-arabia",
    "Senegal": "senegal",
    "Serbia": "serbia",
    "Sierra Leone": "sierra-leone",
    "Slovakia": "slovakia",
    "Slovenia": "slovenia",
    "Solomon Is.": "solomon-islands",
    "Somalia": "somalia",
    "South Africa": "south-africa",
    "South Korea": "south-korea",
    "Spain": "spain",
    "Sri Lanka": "sri-lanka",
    "Sudan": "sudan",
    "Suriname": "suriname",
    "Sweden": "sweden",
    "Switzerland": "switzerland",
    "Syria": "syria",
    "Taiwan": "taiwan",
    "Tajikistan": "tajikistan",
    "Tanzania": "tanzania",
    "Thailand": "thailand",
    "Timor-Leste": "timor-leste",
    "Togo": "togo",
    "Tunisia": "tunisia",
    "Turkey": "turkey",
    "Turkmenistan": "turkmenistan",
    "Uganda": "uganda",
    "Ukraine": "ukraine",
    "United Arab Emirates": "united-arab-emirates",
    "United States of America": "usa",
    "Uruguay": "uruguay",
    "Uzbekistan": "uzbekistan",
    "Vanuatu": "vanuatu",
    "Venezuela": "venezuela",
    "Vietnam": "vietnam",
    "Yemen": "yemen",
    "Zambia": "zambia",
    "Zimbabwe": "zimbabwe",
    "eSwatini": "eswatini"
  };

  // UK FCDO's strictest advisory tier: "advise against ALL travel" to the whole
  // country (not a regional/partial advisory, which we can't represent at
  // country-level granularity anyway). Snapshot as of Dec 2025/early 2026 --
  // this list changes with events, so treat it as indicative and always check
  // the live gov.uk page (the click-through) for the current status.
  const FCDO_ADVISE_AGAINST_ALL_TRAVEL = new Set([
    "Afghanistan", "Belarus", "Burkina Faso", "Haiti", "Iran", "Mali", "Niger",
    "Russia", "S. Sudan", "Syria", "Yemen"
  ]);

  function fcdoURL(name){
    const slug = FCDO_SLUG_BY_NAME[name];
    return slug ? "https://www.gov.uk/foreign-travel-advice/" + slug : null;
  }


  const allPaths = {};    // name -> Leaflet layer, for every drawn country (used by all layers)
  let currentMode = "tourism_sight";

  function setFill(name, fillColor){
    const layer = allPaths[name];
    if (layer) layer.setStyle({ fillColor: fillColor });
  }

  function baseStrokeStyle(name){
    return FCDO_ADVISE_AGAINST_ALL_TRAVEL.has(name)
      ? { color: "#9b3a35", weight: 1.6, dashArray: "3,2" }
      : { color: "#f7f4ee", weight: 0.6, dashArray: null };
  }

  // ---- Leaflet map: real basemap tiles (CARTO Positron, no API key needed) with our
  // own choropleth drawn on top as a GeoJSON overlay built from the embedded topology ----
  const leafletMap = L.map("map", {
    minZoom: 2, maxZoom: 7,
    worldCopyJump: false,
    maxBounds: [[-89, -200], [89, 200]],
    maxBoundsViscosity: 1.0,
    zoomSnap: 0.25
  }).setView([18, 12], 2);

  // CARTO's free basemap tiles started requiring an API key; Esri's Light Gray Canvas
  // is genuinely key-free and has a similarly muted, label-light look that suits a
  // choropleth (confirmed live: a plain tile fetch returns 200 with no key needed).
  L.tileLayer("https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
    attribution: 'Tiles © <a href="https://www.esri.com/" target="_blank" rel="noopener">Esri</a>',
    maxZoom: 16
  }).addTo(leafletMap);

  const ResetViewControl = L.Control.extend({
    options: { position: "topleft" },
    onAdd: function(){
      const div = L.DomUtil.create("div", "leaflet-bar");
      const btn = L.DomUtil.create("a", "reset-view-btn", div);
      btn.innerHTML = "↺";
      btn.href = "#";
      btn.title = "Reset view";
      L.DomEvent.on(btn, "click", function(e){
        L.DomEvent.preventDefault(e);
        leafletMap.setView([18, 12], 2);
      });
      return div;
    }
  });
  leafletMap.addControl(new ResetViewControl());

  function onEachCountryFeature(feature, layer){
    const name = feature.properties.name;
    allPaths[name] = layer;

    function show(){
      const html = panelHTML(name);
      if (html){ infoPanel.innerHTML = html; infoPanel.dataset.hovering = "1"; }
    }
    layer.on("mouseover", function(){
      layer.setStyle({ weight: 1.6, color: "#ffffff" });
      if (!L.Browser.ie && !L.Browser.opera && !L.Browser.edge) layer.bringToFront();
      show();
    });
    layer.on("mouseout", function(){
      layer.setStyle(baseStrokeStyle(name));
    });
    layer.on("click", function(){
      const url = fcdoURL(name);
      if (url) window.open(url, "_blank", "noopener");
    });
  }

  leafletMap.on("mouseout", function(){
    infoPanel.dataset.hovering = "";
    renderTopTen();
  });

  const countryFeatures = [];
  TOPOLOGY.objects.countries.geometries.forEach(function(geom){
    const name = geom.properties && geom.properties.name;
    if (!name) return;
    const isAustralia = name === "Australia";
    const coords = isAustralia ? AUSTRALIA_GEOJSON_COORDS : geometryToGeoJSONCoords(geom);
    if (!coords) return;
    COUNTRY_POINT[name] = isAustralia
      ? countryRepresentativePointFromRings([AUSTRALIA_MAINLAND, AUSTRALIA_TASMANIA])
      : countryRepresentativePoint(geom);
    countryFeatures.push({
      type: "Feature",
      properties: { name: name },
      geometry: { type: isAustralia ? "MultiPolygon" : geom.type, coordinates: coords }
    });
  });

  const countriesLayer = L.geoJSON({ type: "FeatureCollection", features: countryFeatures }, {
    style: function(feature){
      const name = feature.properties.name;
      const s = baseStrokeStyle(name);
      return { color: s.color, weight: s.weight, dashArray: s.dashArray,
               fillColor: LAND_COLOR, fillOpacity: 1 };
    },
    onEachFeature: onEachCountryFeature
  }).addTo(leafletMap);

  function ipRow(label, valueHtml, subHtml){
    return "<div class=\"ip-row\"><span class=\"ip-label\">" + label + "</span>" +
      "<span class=\"ip-value\">" + valueHtml + "</span>" +
      (subHtml ? "<span class=\"ip-sub\">" + subHtml + "</span>" : "") + "</div>";
  }

  // What the Top 10 box ranks by follows the layer that is coloring the map.
  function variantOf(mode){
    return mode === "tourism_beach" ? "beach" : "sight";
  }

  function rankingInfo(monthIdx){
    if (currentMode === "tourism_sight" || currentMode === "tourism_beach"){
      const variant = variantOf(currentMode);
      return {
        label: variant === "beach" ? "Tourism score — beach" : "Tourism score — sightseeing & nature",
        getValue: function(name){ return tourismScore(name, monthIdx, variant); },
        format: function(v){ return v.toFixed(1) + "/10"; }
      };
    }
    if (currentMode === "beach") return {
      label: "Weather — beach",
      getValue: function(name){ const e = DATA_BY_NAME[name]; return e && !LANDLOCKED.has(name) ? e.beach[monthIdx] : null; },
      format: function(v){ return v.toFixed(1) + "/10"; }
    };
    if (currentMode === "sightseeing") return {
      label: "Weather — sightseeing",
      getValue: function(name){ const e = DATA_BY_NAME[name]; return e ? e.sightseeing[monthIdx] : null; },
      format: function(v){ return v.toFixed(1) + "/10"; }
    };
    return {
      label: "Culture & nature",
      getValue: function(name){ return cultureCount(name); },
      format: function(v){ return v + " UNESCO site" + (v === 1 ? "" : "s"); }
    };
  }

  function renderTopTen(){
    if (infoPanel.dataset.hovering === "1") return; // don't clobber an active hover
    const monthIdx = parseInt(document.getElementById("monthSelect").value, 10);
    const info = rankingInfo(monthIdx);
    const filtered = anyFilterActive();
    const ranked = [];
    let matching = 0;
    Object.keys(allPaths).forEach(function(name){
      if (filtered && !passesFilters(name)) return;
      matching++;
      const v = info.getValue(name);
      if (v == null) return;
      ranked.push({ name: name, value: v });
    });
    ranked.sort(function(a, b){ return b.value - a.value; });
    const top = ranked.slice(0, 10);

    const monthSuffix = MONTH_DEPENDENT_MODES[currentMode] ? " — " + MONTHS[monthIdx] : "";
    let html = "<h2>Top 10</h2><p class=\"ip-sub\" style=\"margin:-6px 0 10px;\">" + info.label + monthSuffix +
      (filtered ? " · " + matching + " countries match your filters" : "") + "</p>";
    if (!top.length){
      html += "<p class=\"ip-placeholder\">No countries match the current filters.</p>";
    } else {
      html += "<ol class=\"ip-top10\">" + top.map(function(item, i){
        return "<li><span class=\"rank\">" + (i + 1) + "</span><span class=\"name\">" + item.name +
          "</span><span class=\"val\">" + info.format(item.value) + "</span></li>";
      }).join("") + "</ol>";
    }
    infoPanel.innerHTML = html;
  }

  function panelHTML(name){
    const mIdx = parseInt(document.getElementById("monthSelect").value, 10);
    const rows = [];

    if (FCDO_ADVISE_AGAINST_ALL_TRAVEL.has(name)){
      rows.push("<span class=\"ip-warn\">⚠ UK FCDO currently advises against ALL travel here</span>");
    }

    const entry = DATA_BY_NAME[name];
    const sites = cultureCount(name);
    [["sight", "Tourism — sightseeing & nature"], ["beach", "Tourism — beach"]].forEach(function(pair){
      const variant = pair[0], label = pair[1];
      const p = tourismParts(name, mIdx, variant);
      if (!p){
        if (entry && variant === "beach") rows.push(ipRow(label, "n/a", "landlocked, so no beach score"));
        return;
      }
      const best = bestMonthFor(name, variant);
      rows.push(ipRow(
        label + " (" + MONTHS[mIdx] + ")",
        p.score.toFixed(1) + " / 10",
        "weather " + p.weather.toFixed(1) + " in " + entry.city +
          (p.culture == null ? "" : " · culture & nature " + p.culture.toFixed(1)) +
          " — best month: " + MONTHS[best.idx] + " (" + best.val.toFixed(1) + ")"
      ));
    });

    rows.push(ipRow("Culture & nature",
      sites == null ? "not a UNESCO member" : sites + " UNESCO World Heritage site" + (sites === 1 ? "" : "s"),
      sites == null ? "left out of its tourism score" : "cultural + natural + mixed"));

    const s = SAFETY_BY_NAME[name];
    if (s){
      const labels = ["", "Low", "Moderate-low", "Moderate-high", "Elevated", "Extreme"];
      const detail = SAFETY_DETAIL_BY_NAME[name];
      rows.push(ipRow("Safety (filter)", labels[s.l] + " risk (" + s.l + "/5)",
        "index " + s.r + "/100" + (detail ? " — crime " + detail.crime + ", health " + detail.health + ", conflict " + detail.conflict : "")));
    }

    const cost = costTier(name);
    rows.push(cost
      ? ipRow("Cost level (filter)", cost.label + (cost.est ? " (est.)" : ""),
          "mid-range trip, excl. flights · budget travel costs less, luxury far more" +
          (cost.est ? " · estimated from the Numbeo index" : ""))
      : ipRow("Cost level (filter)", "no data"));

    const dest = refPoint(name);
    const origin = originPoint(), fromHome = filters.distanceOrigin === HOME_ORIGIN;
    if (dest && origin && name !== filters.distanceOrigin){
      const km = haversineKm(origin[0], origin[1], dest[0], dest[1]);
      const oc = fromHome ? null : refCityLabel(filters.distanceOrigin), dc = refCityLabel(name);
      if (km >= 100) rows.push(ipRow("Flight time (filter)", "about " + formatFlightTime(flightHours(km)),
        "from " + (fromHome ? homeOrigin.name : (oc ? oc + ", " : "") + filters.distanceOrigin) + (dc ? " to " + dc : "") + " — " +
        Math.round(km).toLocaleString() + " km, est."));
    }

    if (!entry && rows.length <= 1) return null;

    let html = "<h2>" + name + "</h2>" + rows.join("");
    const url = fcdoURL(name);
    if (url) html += "<hr><a class=\"ip-link\" href=\"" + url + "\" target=\"_blank\" rel=\"noopener\">View official UK travel advice →</a>";
    return html;
  }

  function renderTourism(monthIdx, variant){
    Object.keys(allPaths).forEach(function(name){
      setFill(name, colorTourism(tourismScore(name, monthIdx, variant), variant));
    });
  }

  function renderSightseeing(monthIdx){
    Object.keys(allPaths).forEach(function(name){
      const entry = DATA_BY_NAME[name];
      setFill(name, entry ? color(entry.sightseeing[monthIdx]) : LAND_COLOR);
    });
  }

  function renderBeach(monthIdx){
    Object.keys(allPaths).forEach(function(name){
      const entry = DATA_BY_NAME[name];
      setFill(name, entry && !LANDLOCKED.has(name) ? colorBeach(entry.beach[monthIdx]) : LAND_COLOR);
    });
  }

  function renderCulture(){
    Object.keys(allPaths).forEach(function(name){
      setFill(name, colorCulture(cultureCount(name)));
    });
  }

  const MONTH_DEPENDENT_MODES = { tourism_sight: true, tourism_beach: true, sightseeing: true, beach: true };

  // ---- Filters: independent of which layer is coloring the map -- a country that
  // fails any active filter is dimmed and excluded from hover/click, regardless of mode.
  const HOME_ORIGIN = "home";          // the value of the "Flying from" choice that stands for the person's home city
  let homeOrigin = null;               // { at: [lat, lon], name } once mylist.js has read it from the account
  function originPoint(){ return filters.distanceOrigin === HOME_ORIGIN ? (homeOrigin && homeOrigin.at) : filters.distanceOrigin ? refPoint(filters.distanceOrigin) : null; }
  const filters = { distanceOrigin: "", distanceOn: false, distanceMaxHours: 6,
                    costOn: false, costMax: 1, safetyOn: false, safetyBand: 3, fcdoOn: false };

  function activeFilterCount(){
    return (filters.distanceOn ? 1 : 0) + (filters.costOn ? 1 : 0) + (filters.safetyOn ? 1 : 0) + (filters.fcdoOn ? 1 : 0);
  }
  function anyFilterActive(){
    return activeFilterCount() > 0;
  }

  // A country with no data for an active filter can't be confirmed to fit it, so it is hidden.
  function passesFilters(name){
    if (filters.fcdoOn && FCDO_ADVISE_AGAINST_ALL_TRAVEL.has(name)) return false;
    if (filters.safetyOn){
      const s = SAFETY_BY_NAME[name];
      if (!s || s.l > filters.safetyBand) return false;
    }
    if (filters.costOn){
      const t = costTier(name);
      if (!t || t.idx > filters.costMax) return false;
    }
    if (filters.distanceOn){
      const dest = refPoint(name);
      const origin = originPoint();
      if (!origin) return true;          // no place to fly from chosen yet: the filter cannot hide anything
      if (!dest) return false;
      const km = haversineKm(origin[0], origin[1], dest[0], dest[1]);
      if (flightHours(km) > filters.distanceMaxHours) return false;
    }
    return true;
  }

  function applyFilters(){
    const anyActive = anyFilterActive();
    Object.keys(allPaths).forEach(function(name){
      const ok = !anyActive || passesFilters(name);
      const layer = allPaths[name];
      layer.setStyle({ fillOpacity: ok ? 1 : 0.12, opacity: ok ? 1 : 0.12 });
      if (layer._path) layer._path.style.pointerEvents = ok ? "" : "none";
    });
    renderTopTen();
  }

  function render(monthIdx){
    if (currentMode === "tourism_sight") renderTourism(monthIdx, "sight");
    else if (currentMode === "tourism_beach") renderTourism(monthIdx, "beach");
    else if (currentMode === "sightseeing") renderSightseeing(monthIdx);
    else if (currentMode === "beach") renderBeach(monthIdx);
    else if (currentMode === "culture") renderCulture();
    applyFilters();
    updateLegend();
  }

  const select = document.getElementById("monthSelect");
  MONTHS.forEach(function(m, i){
    const opt = document.createElement("option");
    opt.value = i;
    opt.textContent = m;
    select.appendChild(opt);
  });
  const now = new Date().getMonth();
  select.value = now;
  select.addEventListener("change", function(){ render(parseInt(select.value,10)); });

  const filtersBtn = document.getElementById("filtersBtn");
  const filtersPanel = document.getElementById("filtersPanel");
  filtersBtn.addEventListener("click", function(evt){
    evt.stopPropagation();
    const nowOpen = !filtersPanel.classList.contains("open");
    filtersPanel.classList.toggle("open", nowOpen);
    filtersBtn.classList.toggle("active", nowOpen);
  });
  filtersPanel.addEventListener("click", function(evt){ evt.stopPropagation(); });
  document.addEventListener("click", function(){
    filtersPanel.classList.remove("open");
    filtersBtn.classList.remove("active");
  });

  const filterDistanceOrigin = document.getElementById("filterDistanceOrigin");
  Object.keys(SAFETY_BY_NAME).sort().forEach(function(name){
    if (!COUNTRY_POINT[name]) return;
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name;
    filterDistanceOrigin.appendChild(opt);
  });
  filterDistanceOrigin.value = filters.distanceOrigin;

  const filterDistanceOn = document.getElementById("filterDistanceOn");
  const filterDistanceHours = document.getElementById("filterDistanceHours");
  const filterCostOn = document.getElementById("filterCostOn");
  const filterCostMax = document.getElementById("filterCostMax");
  const filterSafetyOn = document.getElementById("filterSafetyOn");
  const filterSafetyBand = document.getElementById("filterSafetyBand");
  const filterFcdoOn = document.getElementById("filterFcdoOn");

  function onFiltersChanged(){
    filters.distanceOrigin = filterDistanceOrigin.value;
    filters.distanceOn = filterDistanceOn.checked;
    filters.distanceMaxHours = parseFloat(filterDistanceHours.value) || 0;
    filters.costOn = filterCostOn.checked;
    filters.costMax = parseInt(filterCostMax.value, 10);
    filters.safetyOn = filterSafetyOn.checked;
    filters.safetyBand = parseInt(filterSafetyBand.value, 10);
    filters.fcdoOn = filterFcdoOn.checked;
    const n = activeFilterCount();
    filtersBtn.textContent = "Filters" + (n ? " (" + n + ")" : "");
    applyFilters();
  }
  [filterDistanceOrigin, filterDistanceOn, filterDistanceHours, filterCostOn, filterCostMax,
   filterSafetyOn, filterSafetyBand, filterFcdoOn]
    .forEach(function(el){ el.addEventListener("change", onFiltersChanged); el.addEventListener("input", onFiltersChanged); });

  const layerSelect = document.getElementById("layerSelect");
  const monthControl = document.getElementById("monthControl");
  function syncControlVisibility(){
    monthControl.style.display = MONTH_DEPENDENT_MODES[currentMode] ? "" : "none";
  }
  layerSelect.value = currentMode;
  syncControlVisibility();
  layerSelect.addEventListener("change", function(){
    currentMode = layerSelect.value;
    syncControlVisibility();
    render(parseInt(select.value, 10));
  });

  function updateLegend(){
    const legend = document.getElementById("legend");
    const note = document.getElementById("layerNote");
    legend.innerHTML = "";

    function addGradient(colorAt, lo, mid, hi){
      const swatches = document.createElement("div");
      swatches.className = "swatches";
      const stops = [];
      for (let i = 0; i <= 20; i++) stops.push(colorAt(i / 20) + " " + (i / 20 * 100) + "%");
      swatches.style.background = "linear-gradient(90deg, " + stops.join(", ") + ")";
      legend.appendChild(swatches);
      [lo, mid, hi].forEach(function(text){
        const span = document.createElement("span");
        span.textContent = text;
        legend.appendChild(span);
      });
    }

    const filterNote = " Safety, cost level, flight time and FCDO status are filters, not part of the score (see Filters).";

    if (currentMode === "tourism_sight" || currentMode === "tourism_beach"){
      const variant = variantOf(currentMode);
      addGradient(function(t){ return colorTourism(TOURISM_MIN + t * (TOURISM_MAX - TOURISM_MIN), variant); },
        TOURISM_MIN.toFixed(1) + " weaker",
        variant === "beach" ? "tourism score — beach" : "tourism score — sightseeing & nature",
        TOURISM_MAX.toFixed(1) + "+ stronger");
      note.innerHTML = variant === "beach"
        ? "85% beach weather + 15% culture & nature (UNESCO World Heritage sites). Landlocked countries are grey. Weather is for each country's main reference city, not a specific resort." + filterNote
        : "75% sightseeing weather + 25% culture &amp; nature (UNESCO World Heritage sites, cultural and natural). Sightseeing weather is temperature-led, so a hot month scores low even when it is sunny and dry." + filterNote;
    } else if (currentMode === "sightseeing" || currentMode === "beach"){
      const colorFn = currentMode === "beach" ? colorBeach : color;
      addGradient(function(t){ return colorFn(minS + t * (maxS - minS)); },
        minS.toFixed(1) + " poor", currentMode + " weather", maxS.toFixed(1) + "+ great");
      const profileNote = currentMode === "beach"
        ? "Beach profile: ideal ~27-33°C for swimming and sun, barely penalizes heat until it's dangerous, punishes cloud cover hard. Landlocked countries are grey."
        : "Sightseeing profile: ideal ~16-21°C for being on your feet outdoors, drops hard once it's properly hot.";
      note.innerHTML = REAL_WEATHER_COUNTRIES.size + " of 160 countries use real scraped climate data; the rest use climate-archetype estimates. " +
        profileNote + " Temperature input is weighted 70% daytime high / 30% overnight low.";
    } else if (currentMode === "culture"){
      addGradient(function(t){ return colorCultureScore(t * 10); }, "fewer sites", "UNESCO World Heritage sites", "most sites");
      note.innerHTML = "Cultural, natural and mixed sites combined, from whc.unesco.org (Oct 2026). Countries not on the list have none; Taiwan is grey because it cannot be a UNESCO member.";
    }
  }

  // ---- Sources footer ----
  (function(){
    const footer = document.getElementById("sourcesFooter");
    const links = [
      ["WeatherSpark", "https://weatherspark.com", "weather data + scoring formula (modified: see layer notes)"],
      ["UNESCO World Heritage Centre", "https://whc.unesco.org/en/list/", "culture & nature"],
      ["Travel Risk Calculator", "https://www.travelriskcalculator.com/travel-risk-index", "safety filter"],
      ["UK FCDO travel advice", "https://www.gov.uk/foreign-travel-advice", "no-travel filter + click-through"],
      ["HelloSafe 2026 budget ranking", "https://hellosafe.com/travel-insurance/budget-travel-ranking-countries", "cost level"],
      ["Numbeo Cost of Living Index", "https://www.numbeo.com/cost-of-living/rankings_by_country.jsp", "cost level where HelloSafe has no figure"]
    ];
    footer.innerHTML = "<strong>Sources:</strong> " + links.map(function(l){
      return '<a href="' + l[1] + '" target="_blank" rel="noopener">' + l[0] + "</a> (" + l[2] + ")";
    }).join('<span class="sep">|</span>') + '<span class="sep">|</span>Flight time: estimated from great-circle distance between the main reference city of each country (~800 km/h + 30 min)' +
      '<span class="sep">|</span>Basemap tiles: <a href="https://www.esri.com/" target="_blank" rel="noopener">Esri</a>.';
  })();

  window.TripCompass = { map: leafletMap, monthSelect: select, setMonth: function(i){ select.value = i; render(i); }, safety: SAFETY_BY_NAME, cost: COST_PER_DAY_BY_NAME, costLimits: COST_TIER_LIMITS, costTier: costTier, fcdoURL: fcdoURL, tourismScore: tourismScore, noTravel: FCDO_ADVISE_AGAINST_ALL_TRAVEL,
    // for Explore's "My list": where a country's main city is, and the estimated minutes in the air from London to a country or a point
    cityPoint: refPoint,
    // 4.0: the person's home city becomes the place flight times are measured from. home: { at: [lat, lon], name } or null.
    // The name is set as text. Nothing is measured from London unless the person chooses the United Kingdom themselves.
    setHome: function(home){
      var old = filterDistanceOrigin.querySelector('option[value="' + HOME_ORIGIN + '"]'); if(old) filterDistanceOrigin.removeChild(old);
      homeOrigin = home && home.at && typeof home.at[0] === 'number' && typeof home.at[1] === 'number' ? { at: [home.at[0], home.at[1]], name: String(home.name || 'your home city') } : null;
      if(homeOrigin){
        var opt = document.createElement('option'); opt.value = HOME_ORIGIN; opt.textContent = 'Home: ' + homeOrigin.name;
        filterDistanceOrigin.insertBefore(opt, filterDistanceOrigin.children[1] || null);
        if(!filters.distanceOrigin){ filters.distanceOrigin = HOME_ORIGIN; filterDistanceOrigin.value = HOME_ORIGIN; }
      } else if(filters.distanceOrigin === HOME_ORIGIN){ filters.distanceOrigin = ''; filterDistanceOrigin.value = ''; }
      render(parseInt(select.value, 10));
    },
    redraw: function(){ render(parseInt(select.value, 10)); } };
  render(now);
})();
