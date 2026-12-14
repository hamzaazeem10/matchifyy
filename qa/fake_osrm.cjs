// A stand-in OSRM server for browser tests, where the public routing service can't be reached. It is a MOCK: it
// answers in OSRM's format with a made-up three-point path, distance = 1.3 x straight line, at 30 km/h. Tests that use
// it check how Matchify shows a route, never real road data. Usage: node fake_osrm.cjs [port] (default 5599).
// GET /__calls returns how many route requests it served; start coordinates are not logged.
const http = require('http');
const port = Number(process.argv[2] || 5599);
let calls = 0;
const km = (a, b) => {
  const r = (d) => (d * Math.PI) / 180;
  const h = Math.sin(r(b[1] - a[1]) / 2) ** 2 + Math.cos(r(a[1])) * Math.cos(r(b[1])) * Math.sin(r(b[0] - a[0]) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};
http.createServer((req, res) => {
  if (req.url === '/__calls') return res.end(String(calls));
  const m = /^\/route\/v1\/driving\/([-\d.]+),([-\d.]+);([-\d.]+),([-\d.]+)/.exec(req.url);
  if (!m) { res.statusCode = 404; return res.end('{}'); }
  calls++;
  const [a, b] = [[+m[1], +m[2]], [+m[3], +m[4]]];
  const distance = km(a, b) * 1300;
  const mid = [(a[0] + b[0]) / 2 + 0.004, (a[1] + b[1]) / 2];
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ code: 'Ok', routes: [{ distance, duration: distance / (30 / 3.6), geometry: { type: 'LineString', coordinates: [a, mid, b] } }] }));
}).listen(port, () => console.log(`fake OSRM on ${port}`));
