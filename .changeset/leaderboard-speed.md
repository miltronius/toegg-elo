---
"toegg-elo-frontend": patch
---

The Leaderboard graphs react to the mouse much faster.
Hovering a name took 100-400ms in production on staging's data (up to a second in dev): every render rebuilt all three graphs, formatted a date per history row with `toLocaleDateString`, and searched every snapshot for each bump-chart dot. The Leaderboard now caches its derived data, reuses one `Intl.DateTimeFormat` and indexes snapshots per player.
