// Stand-in OSRM (car) and Valhalla (motorcycle) servers for browser tests, where the public routing servers can't be
// reached. It is a MOCK: made-up three-point paths; car distance = 1.30 x straight line at 30 km/h, motorcycle
// distance = 1.25 x straight line at 35 km/h, so the two modes visibly differ. Tests that use it check how Matchify
// shows routes, never real road data. Usage: node fake_routing.cjs [port] (default 5599), then start the API with
// OSRM_URL=http://localhost:5599 VALHALLA_URL=http://localhost:5599/valhalla. Start coordinates are not logged.
const http = require('http');
const port = Number(process.argv[2] || 5599);
const km = (a, b) => {
  const r = (d) => (d * Math.PI) / 180;
  const h = Math.sin(r(b[1] - a[1]) / 2) ** 2 + Math.cos(r(a[1])) * Math.cos(r(b[1])) * Math.sin(r(b[0] - a[0]) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};
const enc = (pts) => {
  // Encoded polyline, precision 6 (Valhalla's format).
  let out = '', pl = 0, pg = 0;
  const e = (v) => { v = v < 0 ? ~(v << 1) : v << 1; let s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
  for (const [lat, lng] of pts) { const a = Math.round(lat * 1e6), b = Math.round(lng * 1e6); out += e(a - pl) + e(b - pg); pl = a; pg = b; }
  return out;
};
http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.method === 'POST' && req.url === '/valhalla/route') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const q = JSON.parse(body);
      if (q.costing !== 'motorcycle') { res.statusCode = 400; return res.end(JSON.stringify({ error_code: 125, error: 'No costing method found' })); }
      const [a, b] = q.locations.map((l) => [l.lon, l.lat]);
      const d = km(a, b) * 1.25;
      const mid = [(a[1] + b[1]) / 2, (a[0] + b[0]) / 2 - 0.004];
      res.end(JSON.stringify({ trip: { status: 0, summary: { length: d, time: (d / 35) * 3600 }, legs: [{ shape: enc([[a[1], a[0]], mid, [b[1], b[0]]]) }] } }));
    });
    return;
  }
  const m = /^\/route\/v1\/driving\/([-\d.]+),([-\d.]+);([-\d.]+),([-\d.]+)/.exec(req.url);
  if (!m) { res.statusCode = 404; return res.end('{}'); }
  const [a, b] = [[+m[1], +m[2]], [+m[3], +m[4]]];
  const distance = km(a, b) * 1300;
  const mid = [(a[0] + b[0]) / 2 + 0.004, (a[1] + b[1]) / 2];
  res.end(JSON.stringify({ code: 'Ok', routes: [{ distance, duration: distance / (30 / 3.6), geometry: { type: 'LineString', coordinates: [a, mid, b] } }] }));
}).listen(port, () => console.log(`fake routing on ${port}`));
