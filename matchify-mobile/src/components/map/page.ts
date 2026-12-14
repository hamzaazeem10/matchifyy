import type { Colors } from '@/theme/tokens';
import { LEAFLET_CSS, LEAFLET_JS } from './leaflet.generated';

/*
 * The map itself: one small web page with Leaflet and OpenStreetMap's tiles, as on the website, shown in a web view.
 * Free and without an API key (tile policy: https://operations.osmfoundation.org/policies/tiles/). The app tells it
 * what to draw with show(); it answers with the messages below. It loads nothing but map tiles.
 */

export interface GeoPoint {
  lat: number;
  lng: number;
}
export interface GeoBounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}
export interface Pin extends GeoPoint {
  id: string;
  name: string;
}
export interface MapView {
  pins: Pin[];
  selectedId?: string | null;
  /** Where the player is, with the distance they search within. */
  origin?: GeoPoint | null;
  radiusKm?: number | null;
  /** Move the map to the pins; off after "Search this area", so it stays where the person put it. */
  fit: boolean;
}
export type MapMessage = { type: 'ready' } | { type: 'pin'; id: string } | { type: 'map' } | { type: 'area'; bounds: GeoBounds };

/** Between Islamabad and Rawalpindi, as on the website. */
export const DEFAULT_CENTER: GeoPoint = { lat: 33.66, lng: 73.06 };

/** A script that calls show() in the page. Escaped, since venue names are typed by people. */
export const showScript = (view: MapView) => `show(${JSON.stringify(view).replace(/</g, '\\u003c')});true;`;

/** What the page said, or null when it isn't one of its messages. */
export function readMessage(data: string): MapMessage | null {
  try {
    const m = JSON.parse(data) as MapMessage;
    if (m.type === 'ready' || m.type === 'map') return { type: m.type };
    if (m.type === 'pin' && typeof m.id === 'string') return { type: 'pin', id: m.id };
    if (m.type === 'area' && [m.bounds.minLat, m.bounds.maxLat, m.bounds.minLng, m.bounds.maxLng].every(Number.isFinite)) return { type: 'area', bounds: m.bounds };
  } catch {
    // Not ours.
  }
  return null;
}

// Runs in the page. Plain browser JavaScript as text, so React Native's compiler leaves it alone.
const SCRIPT = `
var still = STILL, map = L.map('map', { zoomControl: !still, dragging: !still, touchZoom: !still, doubleClickZoom: !still, scrollWheelZoom: !still, boxZoom: false, keyboard: !still, tap: !still });
map.setView([CENTER_LAT, CENTER_LNG], still ? 15 : 11);
map.attributionControl.setPrefix(false);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
function say(m) { if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(m)); }
function icon(on) { return L.divIcon({ className: 'pin' + (on ? ' on' : ''), html: '<span></span>', iconSize: [40, 40], iconAnchor: [20, 36] }); }
var layer = L.layerGroup().addTo(map), moved = 0, fitted = '';
function show(v) {
  layer.clearLayers();
  if (v.origin) {
    if (v.radiusKm) L.circle([v.origin.lat, v.origin.lng], { radius: v.radiusKm * 1000, color: '#4c9eeb', weight: 1, fillOpacity: 0.08, interactive: false }).addTo(layer);
    L.circleMarker([v.origin.lat, v.origin.lng], { radius: 7, color: '#ffffff', weight: 2, fillColor: '#4c9eeb', fillOpacity: 1, interactive: false }).addTo(layer);
  }
  v.pins.forEach(function (p) {
    var m = L.marker([p.lat, p.lng], { icon: icon(p.id === v.selectedId), title: p.name, alt: p.name, interactive: !still, zIndexOffset: p.id === v.selectedId ? 1000 : 0 }).addTo(layer);
    if (!still) m.on('click', function (e) { L.DomEvent.stopPropagation(e); say({ type: 'pin', id: p.id }); });
  });
  var points = v.pins.concat(v.origin ? [v.origin] : []).map(function (p) { return [p.lat, p.lng]; }), key = JSON.stringify(points);
  if (!v.fit) { fitted = ''; return; }
  if (!points.length || key === fitted) return;
  fitted = key;
  if (points.length === 1) map.setView(points[0], still ? 15 : Math.max(map.getZoom(), 13));
  else map.fitBounds(points, { padding: [40, 40], maxZoom: 14 });
}
// Only moves the person makes count: the map also moves by itself to fit the results.
// Lifting the finger counts too, so a slow drag isn't missed.
['pointerdown', 'touchstart', 'pointerup', 'touchend', 'wheel'].forEach(function (e) { document.addEventListener(e, function () { moved = Date.now(); }, { passive: true, capture: true }); });
function r(n) { return Math.round(n * 1e5) / 1e5; }
map.on('moveend', function () {
  if (still || Date.now() - moved > 3000) return;
  var b = map.getBounds();
  say({ type: 'area', bounds: { minLat: r(b.getSouth()), maxLat: r(b.getNorth()), minLng: r(b.getWest()), maxLng: r(b.getEast()) } });
});
map.on('click', function () { say({ type: 'map' }); });
say({ type: 'ready' });
`;

export function mapPage({ colors: c, dark, still = false, center = DEFAULT_CENTER }: { colors: Colors; dark: boolean; still?: boolean; center?: GeoPoint }): string {
  const script = SCRIPT.replace('STILL', String(still)).replace('CENTER_LAT', String(Number(center.lat))).replace('CENTER_LNG', String(Number(center.lng)));
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https://tile.openstreetmap.org data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>${LEAFLET_CSS}
html,body,#map{height:100%;margin:0}
.leaflet-container{background:${c.surfaceRaised};font-family:sans-serif}
.pin{background:none;border:0}
.pin span{display:block;width:22px;height:22px;margin:8px 7px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:${c.brand};border:2px solid #fff;box-shadow:0 2px 6px rgb(0 0 0/.45)}
.pin.on span{background:#f0a43a;width:28px;height:28px;margin:2px 4px}
.leaflet-bar a{background:${c.surface};color:${c.text};border-color:${c.border};width:44px!important;height:44px!important;line-height:44px!important}
.leaflet-control-attribution{background:${c.surface}!important;color:${c.textMuted}}
.leaflet-control-attribution a{color:${c.text}}
${dark ? '.leaflet-tile-pane{filter:invert(1) hue-rotate(180deg) brightness(.9) contrast(.9)}' : ''}
</style></head><body><div id="map" role="application" aria-label="Map"></div>
<script>${LEAFLET_JS}</script><script>${script}</script></body></html>`;
}
