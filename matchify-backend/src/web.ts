import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import express from 'express';
import helmet from 'helmet';
import type { Express } from 'express';

/*
 * Optional: serve the built web app (matchify-web/dist) from the API itself, so the whole site is one service on one
 * address and sign-in cookies stay first-party. Turned on by WEB_DIST. Without it the API serves only /api.
 */

/**
 * The same policy as the nginx config: map tiles from the tile provider over https, "Sign in with Google" from
 * accounts.google.com/gsi (its script, button frame and styles), everything else this site. Card payments happen on
 * Stripe's own page (a full redirect), so they need nothing here.
 */
const GSI = 'https://accounts.google.com/gsi/';
export const WEB_CSP = {
  defaultSrc: ["'self'"],
  scriptSrc: ["'self'", `${GSI}client`],
  styleSrc: ["'self'", "'unsafe-inline'", `${GSI}style`],
  imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
  fontSrc: ["'self'", 'data:'],
  connectSrc: ["'self'", GSI],
  frameSrc: [GSI],
  objectSrc: ["'none'"],
  baseUri: ["'self'"],
  formAction: ["'self'"],
  frameAncestors: ["'none'"],
};

export function serveWeb(app: Express, dir: string): void {
  const root = resolve(dir);
  const index = join(root, 'index.html');
  if (!existsSync(index)) throw new Error(`WEB_DIST=${dir} has no index.html. Build the web app first (npm run build in matchify-web).`);
  const headers = helmet({
    contentSecurityPolicy: { useDefaults: false, directives: WEB_CSP },
    permittedCrossDomainPolicies: false,
    // Google's sign-in popup must be able to report back to this page.
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    // OpenStreetMap's tile servers refuse requests without a Referer; this sends only the site's origin to other sites.
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  });
  app.use((req, res, next) => (req.path.startsWith('/api/') ? next() : headers(req, res, next)));
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), payment=(), geolocation=(self)');
    next();
  });
  // Hashed build files never change: cache for a year. Everything else (index.html) is re-checked every time.
  app.use('/assets', express.static(join(root, 'assets'), { immutable: true, maxAge: '365d' }));
  // An old asset after a new release: a plain 404, not the app's page.
  app.use('/assets', (_req, res) => void res.status(404).type('text/plain').send('Not found'));
  // Express skips folders that start with a dot. Android reads assetlinks.json here before it opens our links in the app.
  app.use('/.well-known', express.static(join(root, '.well-known'), { index: false }));
  app.use(express.static(root, { index: false, setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));
  app.get(/^\/(?!api\/).*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(index);
  });
}
