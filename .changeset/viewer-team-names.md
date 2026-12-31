---
"toegg-elo-frontend": patch
---

Viewers see the players' anonymous names instead of custom team names.
Team names can contain real names, so `20261231_close_direct_writes.sql` lets only `user` and `admin` read `team_names`. It also drops the policies that let a `user` insert `matches` and `elo_history` rows or change existing `player_achievements` directly.
