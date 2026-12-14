// Packs Leaflet (the website's map library) into one file the app's map page can use offline from npm: `npm run build:map`.
// Run it again after changing the leaflet version. The result is committed, so a normal build doesn't need this.
import { readFileSync, writeFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../node_modules/leaflet/${path}`, import.meta.url), 'utf8');
const { version } = JSON.parse(read('package.json'));
const js = read('dist/leaflet.js').replace(/\n?\/\/# sourceMappingURL=.*\s*$/, '');
// The marker and layer-switch pictures aren't used (pins are drawn with CSS), so their files aren't asked for.
const css = read('dist/leaflet.css').replace(/url\([^)]*\)/g, 'none');
if (js.includes('</script')) throw new Error('This Leaflet build can’t be placed inside a <script> tag.');

writeFileSync(
  new URL('../src/components/map/leaflet.generated.ts', import.meta.url),
  `// Made by scripts/build-map.mjs from leaflet ${version} (BSD-2-Clause). Don't edit.\n/* eslint-disable */\nexport const LEAFLET_JS: string = ${JSON.stringify(js)};\nexport const LEAFLET_CSS: string = ${JSON.stringify(css)};\n`,
);
console.log(`leaflet ${version} packed`);
