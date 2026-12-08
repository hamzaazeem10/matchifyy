# Accessibility

## What is checked automatically

`src/test/a11y.test.tsx` runs **axe-core** over the main screens of every role and fails on any violation:

- Public: sign in, register, landing page.
- Owner: dashboard, slots, bookings, payments, analytics, facilities, courts, settings, tournaments, notifications.
- Player/captain: dashboard, discover, facility page, booking flow, matches, teams, team page, my bookings, profile,
  not-found state, tournaments, tournament page, security and notification settings.
- Admin: dashboard, users, facilities, reviews.
- Open dialogs: global search (with results) and create match.

Issues this found and fixed: sign-in/register had no `main` landmark; two data tables had an unnamed actions column;
card lists skipped a heading level; pages with a side panel had two unnamed `aside` regions.

## Built in by design

Every form control has a visible label or an accessible name; errors are announced (`role="alert"`) and tied to their
field; status is never conveyed by colour alone (badges carry text, winners carry a tick and text); lists of results are
real lists; dialogs trap focus and close with Escape; the star rating uses native radio inputs (arrow keys work);
progress and score bars expose `progressbar` semantics; the search is keyboard-driven (Ctrl/Cmd+K, arrow keys);
decorative icons are hidden from assistive technology.

## NOT verified (needs a real browser and a person)

- **Colour contrast.** axe can't compute it without layout. Run Lighthouse or axe DevTools in Chrome on each screen,
  particularly muted text (`text-text-faint`) on the dark surfaces and the brand green on its soft background.
- **Screen reader behaviour** (VoiceOver, NVDA, TalkBack): announcements for toasts, dialogs and live regions.
- **Keyboard flow in a real browser:** focus order, visible focus rings, focus return after closing a dialog.
- **Zoom and reflow:** 200% and 400% zoom, narrow phone widths, the bracket's horizontal scroll.
- **Touch targets** on mobile (aim for 44 px) and **reduced motion** (count-up numbers and fade animations).
- **Minor:** "not found" and error states on detail pages have no `h1` (they use the error component's `h3`).

## Manual QA checklist (per screen)

Tab through with no mouse; zoom to 200%; turn on a screen reader and read the page top to bottom; check the page at 360 px
wide; check it with `prefers-reduced-motion`; run Lighthouse accessibility and fix contrast findings.
