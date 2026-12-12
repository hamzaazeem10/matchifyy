# Light theme redesign (12 Dec 2026)

Light mode now follows the "matchday orange" look: a bold orange sidebar with white text, a warm cream-peach page
background, white cards with a soft orange shadow, orange primary buttons with a glow, orange selected chips, tabs and
booking steps, and condensed uppercase headlines with an orange bar. Dark mode is unchanged (checked by comparing
screenshots of 19 pages before and after).

Where it lives:
- `matchify-web/src/index.css`: the light colour tokens, new tokens (`brand-bright`, `selected`, `sidebar-*`) and the
  light-only skins (`.app-canvas`, `.sidebar-skin`, `.header-skin`, `--card-shadow`, `--brand-glow`). Every dark value
  is set under `[data-theme="dark"]`, so dark mode looks exactly as before.
- Sidebar, mobile menu, header, logo, buttons, cards, stat cards, tabs, chips, booking stepper, switches, pagination,
  hero buttons and the auth / landing / error page backgrounds use those tokens.

Contrast: white text on the orange fills and the sidebar, and orange text on the cream background, are 4.5:1 or
better (WCAG AA). The orange is a little deeper than pure "neon" orange for that reason; the brighter orange
(`brand-bright`) is used only for decoration (glows, bars, the top of the sidebar).

Checks: web tests 764 passed, type check, lint and production build clean.
