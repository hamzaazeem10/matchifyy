import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { adminFacilitiesRouter } from './admin/facilities.js';
import { adminUsersRouter } from './admin/users.js';
import { adminAdminsRouter } from './admin/admins.js';
import { scorersRouter } from './bookings/scorers.js';
import { analyticsRouter } from './reports/analytics.js';
import { ownerDashboardRouter } from './reports/dashboard.js';
import { reportsRouter } from './reports/routes.js';
import { pricingRouter } from './pricing/routes.js';
import { staffRouter } from './staff/routes.js';
import { authRouter } from './auth/routes.js';
import { bookingsRouter } from './bookings/routes.js';
import { ownerSettingsRouter } from './bookings/settings.js';
import { IMAGE_BODY_LIMIT, IMAGE_BODY_PATHS, manualPaymentsRouter, paymentAccountRouter } from './payments/manual.js';
import { config } from './config.js';
import { pool } from './db.js';
import { paymentsRouter } from './payments/routes.js';
import { notificationPreferencesRouter, notificationsRouter } from './notifications/routes.js';
import { playersRouter } from './people/reliability.js';
import { mySportsRouter, profilesRouter } from './people/profiles.js';
import { matchesRouter } from './matches/routes.js';
import { teamsRouter } from './teams/routes.js';
import { tournamentsRouter } from './tournaments/routes.js';
import { adminReviewsRouter, groundReviewsRouter } from './reviews/routes.js';
import { errorHandler, notFoundHandler } from './errors.js';
import { sportsRouter } from './sports.js';
import { statsRouter } from './stats/public.js';
import { usersRouter } from './users/routes.js';
import { courtsRouter } from './venues/courts.js';
import { discoveryRouter } from './venues/discovery.js';
import { discoveredRouter } from './facilities/routes.js';
import { facilitiesRouter } from './venues/facilities.js';
import { slotsRouter } from './venues/slots.js';
import { walletRouter } from './wallet/routes.js';
import { retiredCardRouter, retiredStripeWebhookRouter } from './wallet/retiredCard.js';
import { assistantAdminRouter, assistantRouter, supportRouter } from './assistant/routes.js';
import { matchInvitationsRouter } from './ai/matching.js';
import { rivalsRouter } from './ai/rivals.js';
import { aiRouter } from './ai/routes.js';

import { serveWeb } from './web.js';
import { requestLogger } from './logger.js';
import { geoRouter } from './geo/routes.js';
import { routeRouter } from './geo/routing.js';
import { migrationAdvice, missingMigrations } from './schemaCheck.js';
import { attendanceRouter } from './attendance/routes.js';
import { recommendedMatchesRouter } from './ai/openMatches.js';
import { policiesRouter } from './admin/policies.js';
import { adminAdvertsRouter, advertsRouter } from './adverts/routes.js';
import { eventsRouter } from './events/routes.js';
import { MEDIA_BODY_PATHS, mediaRouter } from './media/images.js';
import { directoryRouter } from './people/directory.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY);
  app.use(requestLogger);

  // The API's own responses get Helmet's defaults; the web app (if served from here) gets its own policy in web.ts.
  app.use('/api', helmet());
  app.use(
    cors({
      origin: (origin, done) => done(null, !origin || config.corsOrigins.includes(origin)),
      credentials: true,
      // Lets a frontend on another domain read the id it can quote when reporting a problem.
      exposedHeaders: ['X-Request-Id'],
    }),
  );
  app.use('/api/payments/stripe/webhook', retiredStripeWebhookRouter); // card payments retired: 410
  // Bodies that carry an image (a QR code, a transfer receipt, a photo) get a larger limit; everything else stays at 100 kB.
  app.use([...IMAGE_BODY_PATHS, ...MEDIA_BODY_PATHS], express.json({ limit: IMAGE_BODY_LIMIT }));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  const api = express.Router();
  api.get('/health', async (_req, res) => {
    // Not ready until the database has every migration this version needs: Render then keeps the previous version.
    const missing = await missingMigrations();
    if (missing.length) {
      res.status(503).json({ status: 'migration_needed', missing, message: migrationAdvice(missing) });
      return;
    }
    res.json({ status: 'ok' });
  });
  api.use('/auth', authRouter);
  api.use('/users/me/notification-preferences', notificationPreferencesRouter);
  api.use('/users/me/sports', mySportsRouter);
  api.use('/users', usersRouter);
  api.use('/sports', sportsRouter);
  api.use('/stats', statsRouter);
  api.use(attendanceRouter); // no-shows, penalties, cancellation policy (6.8); each route checks its own access
  api.use('/grounds', groundReviewsRouter); // POST /grounds/:id/reviews (players); everything else is the owner's
  api.use('/grounds', facilitiesRouter);
  api.use('/courts', courtsRouter);
  api.use('/slots', slotsRouter);
  api.use('/facilities', discoveryRouter);
  api.use('/discovered-facilities', discoveredRouter); // places found on the map: read-only, never bookable
  api.use('/admin/facilities', adminFacilitiesRouter);
  api.use('/bookings', manualPaymentsRouter); // /bookings/:id/payment: bank transfers checked by the venue
  api.use('/bookings', bookingsRouter);
  api.use('/payments', paymentsRouter);
  api.use('/wallet', retiredCardRouter); // card top-ups retired: 410
  api.use('/wallet', walletRouter);
  api.use('/owners', paymentAccountRouter); // /owners/me/payment-account: bank details and QR code
  api.use('/owners', ownerSettingsRouter);
  api.use('/owner', ownerDashboardRouter);
  api.use('/analytics', analyticsRouter);
  api.use('/reports', reportsRouter);
  api.use('/pricing', pricingRouter);
  api.use('/staff', staffRouter);
  api.use('/players', playersRouter); // /players/reliability first, then profiles at /players/:id
  api.use('/players', directoryRouter); // GET /players: people by sport
  api.use('/players', profilesRouter);
  api.use('/matches', recommendedMatchesRouter); // GET /matches/recommended, before /matches/:id
  api.use('/matches', matchInvitationsRouter); // invitations and suggested players, before /matches/:id
  api.use('/matches', matchesRouter);
  api.use('/teams', teamsRouter);
  api.use('/tournaments', tournamentsRouter);
  api.use('/events', eventsRouter); // what's on: tournaments and matches together
  api.use('/adverts', advertsRouter);
  api.use('/media', mediaRouter); // profile photos and advert pictures (public, random ids)
  api.use('/notifications', notificationsRouter);
  api.use('/admin/policies', policiesRouter); // system-level controls (no-show penalties, AI alert thresholds)
  api.use('/admin/adverts', adminAdvertsRouter);
  api.use('/admin/admins', adminAdminsRouter); // the main admin adds and removes junior admins
  api.use(scorersRouter); // /bookings/:id/scorer, /bookings/:id/score, /scoring (migration 026)
  api.use('/admin', adminReviewsRouter);
  api.use('/admin', adminUsersRouter);
  api.use('/admin/assistant', assistantAdminRouter);
  api.use('/rivals', rivalsRouter);
  api.use('/assistant', assistantRouter);
  api.use('/support', supportRouter);
  api.use('/ai', aiRouter);
  api.use('/geo/route', routeRouter); // road route, distance and time to a venue (open to guests; before /geo's sign-in)
  api.use('/geo', geoRouter); // address search and reverse geocoding (OpenStreetMap Nominatim)

  app.use('/api', api);
  if (config.WEB_DIST) serveWeb(app, config.WEB_DIST);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
