# TöggElo   

A dashboard to track 2v2 table soccer (foosball) matches and rank players using the Elo ranking system.

## Features

- Record 2v2 matches and automatically recalculate Elo ratings
- **Timeline** - reverse-chronological daily activity feed showing match results (with per-player Elo deltas), achievements earned, rank changes, and season transitions; shown first to logged-in users
- **Leaderboard** with player rankings, sortable by Elo / name / winrate, with Elo history charts; season-filtered
- **Player detail modal** with Elo progression, winrate chart, Top Enemy & Nemesis stats, season dropdown, and ‹ › keyboard navigation (← → / A D)
- **Teams tab** - all player pairs (≥ 2 matches) with combined Elo, win rate, nemesis rival, custom names/colors; season-filtered
- **Statistics** - headline season/all-time stats: games played, active players, longest win streak 🔥 and lose streak 🥶, best/worst day, biggest single win/loss, highest/lowest Elo, busiest day, win-rate leader, season start/end dates, a games-by-weekday chart, and a GitHub-style daily-activity heatmap (spans at least the last ~3 months, with the first official day marked in purple)
- **Achievements tab** - per-player achievement tracking; the overview's hover tooltip lists who earned each achievement, and for common ones flips to show who hasn't earned it yet (users/admins only)
- **Admin tab** - user role management, one-click achievement recompute, and message-banner management (admins only)
- **Message banner** - announcements scrolling right-to-left across the top of the app. Admins can write one, schedule it (show from / show until, with 1 week / 2 weeks / 1 month presets), aim it at everyone or at signed-in users only, switch it on and off, and drag banners into the order they scroll. A new season announces itself automatically for 14 days; that banner is editable like any other, and left alone it shows in each viewer's own language
- **Profile pictures** for players and teams - click the round picture in a player's or team's dialog to upload one (cropped and scaled in the browser). Shown to signed-in users and admins only, so viewers' anonymous names stay anonymous
- Match history with per-match Elo changes and season badge
- Season support: all views filter by season; each season has its own K-factor

#### Miscellaneous

- Role-based access: viewers (read-only), users (record matches, edit, achievements), admins (full control)
- Magic link login
- Player pickers (Record Match, Teams filter) are type-to-find autocompletes, listed alphabetically and searchable without accents - typing `muller` finds `Müller`
- Themes: Light mode, Dark mode, Windows 95 mode
- Languages: English and German, switchable via an EN/DE toggle in the header; choice is saved in a cookie. Dates always render in Swiss/German format (dd.mm.yyyy) regardless of language

## Elo Calculation

Each player starts at **1500 Elo**. After every match, ratings are updated using the standard Elo formula with **K = 32**.

In a 2v2 match, each player is evaluated individually against both opponents. The expected score for a player is averaged across both opponents:

```
E = ( 1/(1 + 10^((Ra - P)/400)) + 1/(1 + 10^((Rb - P)/400)) ) / 2
```

Where `P` is the player's current Elo and `Ra`, `Rb` are the two opponents' ELOs.

The new rating is then:

```
newELO = oldELO + K * (actual - expected)
```

Where `actual` is `1` for a win and `0` for a loss. All four players in a match are updated this way, and the changes are recorded in the Elo history for trend visualization.

K-factor is configurable per season (default 32).

## Tech Stack

- **Frontend:** React 19 + Vite + TypeScript
- **i18n:** react-i18next (English + German)
- **Backend:** Supabase (PostgreSQL, Auth, Row-Level Security)
- **Elo calculation:** Deno edge function

## Supabase Setup & Deployment

> https://supabase.com/docs/guides/functions/deploy

1. Create a [Supabase](https://supabase.com) project and run the migrations in `supabase/migrations/` in order.

   Migrations are applied by hand in the SQL editor, so they are written to be
   re-runnable - running one twice is a no-op rather than an error. Filename
   order matters: later files alter tables the earlier ones create.

2. Install the [Supabase CLI](https://supabase.com/docs/guides/cli/getting-started).

   **Windows (Scoop - recommended):**

   Install Scoop:

   ```powershell
   Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser
   Invoke-RestMethod -Uri https://get.scoop.sh | Invoke-Expression
   ```

   ```powershell
   scoop bucket add supabase https://github.com/supabase/scoop-bucket.git
   scoop install supabase
   ```

   **macOS/Linux (Homebrew):**

   ```bash
   brew install supabase/tap/supabase
   ```

   > Note: `npm install -g supabase` is not supported by the Supabase CLI.

3. Log in to the Supabase CLI and link your project:

   ```bash
   supabase login
   supabase projects list
   supabase link --project-ref <your-project-ref>
   ```

4. Deploy the edge function:

   > Run the command from the root of the project!

   ```bash
   supabase functions deploy calculate-elo --project-ref <your-project-ref>
   ```

5. Copy `frontend/.env.example` to `frontend/.env.local` and fill in your Supabase URL and anon key.

6. Install dependencies and start the dev server:

   ```bash
   cd frontend
   pnpm install
   pnpm dev
   ```

The app runs at `http://localhost:5173`.

## Deployment

Frontend is on Vercel (one project, auto-deployed). Edge function must be deployed manually to the matching Supabase project after each change.

### Preview / staging

1. Open a pull request - Vercel preview deployment is created automatically.

2. Deploy the edge function to the **staging** Supabase project:

   ```bash
   supabase functions deploy calculate-elo --project-ref <staging-project-ref>
   ```

### Production

1. Merge the pull request - Vercel deploys to production automatically.

2. Deploy the edge function to the **production** Supabase project:

   ```bash
   supabase functions deploy calculate-elo --project-ref <prod-project-ref>
   ```

### Releases

The app's version is shown next to the title - click it for the changelog ("What's new"). Versions come from `frontend/CHANGELOG.md` and `frontend/package.json`; **1.0.0 is the release that introduced seasons** (2026-04-04), earlier work is 0.x.

1. Every PR with a user-visible change includes a changeset: `pnpm changeset`, pick patch / minor / major and write a one-line note for players (details on further lines). See `.changeset/README.md`. Internal PRs skip it; changeset-bot comments on every PR.
2. After merging, the Release workflow opens/updates the **"Release: version packages"** PR with the version bump and the new, dated changelog section. CI doesn't run on that PR - it was already run on `main`.
3. Merge it: Vercel deploys, and the workflow tags `vX.Y.Z` and creates the GitHub Release.
4. Optionally announce it: Admin → Message Banner → **Announce** (a 14-day banner that opens the changelog when clicked).

The changelog is plain markdown and can be edited by hand - to reword entries, or to put a change into the current release instead of a new one: add the entry under the newest `## x.y.z (date)` heading and merge without a changeset. The newest heading must match the version in `frontend/package.json`, or the release won't be tagged.

One-time setup (done): changeset-bot installed on the repo; *Settings → Actions → General → Allow GitHub Actions to create and approve pull requests* enabled; `supabase/migrations/20260926_release_banners.sql` applied.

## Scripts

```bash
pnpm dev      # Start development server
pnpm build    # Production build
pnpm lint     # Lint
pnpm test     # Run Vitest unit/component tests
```
