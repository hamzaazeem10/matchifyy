# AI integration

```
browser ──/api──▶ matchify-backend ──X-API-Key──▶ matchify-ai (FastAPI)
                        │                               │
                        └──── Supabase PostgreSQL ◀─────┘ (read-only)
```

The web app never calls the AI service. It calls the backend (`VITE_LIVE_MODULES` includes `ai`), which:

- checks who is asking (an owner only sees no-show risk for their own bookings, a player only their own load);
- calls the AI service with a 2.5-second limit, and after three failures stops trying for 30 seconds;
- answers with a rule-based result whenever the AI service doesn't (estimates from reliability and history, keyword
  matching in the assistant), so a screen never waits on it or breaks without it. `source` says which one answered.

The AI service learns from Matchify's own bookings, attendance and chat questions (blended with synthetic data only
while there is little real data) and only puts a retrained model live when it tests at least as well on the newest real
data. See `matchify-ai/README.md`.

## Where each feature appears

| Screen | Feature | Endpoint |
|---|---|---|
| Player dashboard | *Suggested times* (open slots at the player's usual days, times and places), *Training load*, recommended facilities with reasons | `/ai/slot-suggestions`, `/ai/injury-risk`, `/ai/recommendations` |
| Booking flow | Rest advice before paying when the session takes the week to High or Critical (Critical needs a tick; never blocks); other times when the chosen slot was taken | `/ai/injury-risk?slot_id`, `/ai/alternatives?slot_id` |
| Owner booking drawer | No-show risk with reasons | `/ai/no-show?booking_ids` |
| Analytics (owners) | 7-day demand forecast, day × hour heat map, busy-day warning | `/ai/demand` |
| Match page (organizer) | Suggested players with their score breakdown; invite, withdraw | `/matches/:id/suggested-players`, `/matches/:id/invitations` |
| Match page / Matches (invitee) | Accept or decline an invitation; *You're invited* list | `/matches/invitations/…` |
| Rivals | Rivals with head-to-head, rematch suggestions and challenges, leaderboard, opt out | `/rivals…` |
| Chat button (everyone) | The assistant; feedback; hand-over to support | `/assistant/…` |
| Support | Your tickets; admins: all tickets, transcript, reply and resolve | `/support/tickets…` |
| Admin → AI | Models, real-data share, test scores, history, retrain, usage, questions to label | `/ai/status`, `/ai/retrain`, `/admin/assistant/questions` |
| Notifications | *Smart suggestions* category (switch off in Settings → Notifications) | — |

In demo mode (no backend) the same screens show small samples built from the demo data.
