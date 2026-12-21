---
"toegg-elo-frontend": minor
---

Profile pictures: players and teams can now have a picture, shown in the leaderboard, the Teams tab and their detail dialogs.
Click the round picture in a player's or team's dialog to upload one (cropped to a square and scaled to 256×256 in the browser) or remove it. A player's picture follows the rename rule (`set_player_avatar`), a team's can be set by any user (`set_team_avatar`). Pictures are only sent to users and admins - viewers and logged-out visitors keep seeing anonymous names without faces. Needs `20261221_avatars.sql` applied first.
