---
"toegg-elo-frontend": minor
---

Admins can delete and restore players.
New "Players" list in the Admin tab. A player without matches is removed for good; one with matches is flagged (`players.deleted_at`), so history, past seasons and everyone else's ratings stay. Deleted players leave the pickers, the ballot and the all-time table, and carry a "Deleted" badge in their player details. The Leaderboard graphs hide them behind a "Hide deleted players" switch (on by default); switched off, their lines end at the deletion date, which an admin can move back to their last game at most. Lines in both graphs now start at a player's first match rather than at the league's first day. The list shows everyone's last game and sorts by it. Needs `20261215_soft_delete_players.sql` (`delete_player`, `restore_player`, `set_player_deletion_date`), which also stops a `user` from adding a player with a custom Elo or record.
