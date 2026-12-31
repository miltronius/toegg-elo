# toegg-elo-frontend

## 1.15.0 (2026-12-31)

### Minor Changes

- [#152](https://github.com/miltronius/toegg-elo/pull/152) [`d8eb78e`](https://github.com/miltronius/toegg-elo/commit/d8eb78e6997e6dcf3cc8ac97756e2281a6894a3c) Thanks [@miltronius](https://github.com/miltronius)! - Admin tab: sort and filter the user and player lists, and collapse each card.
  `AdminTable.tsx` / `lib/tableSort.ts` hold the shared sortable headings, search and filter toggle; `AdminCard.tsx` is the collapsible card, remembered per device. The link buttons in User Management now line up.

- [#159](https://github.com/miltronius/toegg-elo/pull/159) [`6cbfb7a`](https://github.com/miltronius/toegg-elo/commit/6cbfb7a0b80dc88fbe49d32c24490675f3e5c390) Thanks [@miltronius](https://github.com/miltronius)! - Wider Leaderboard graphs, with a player list beside them: click someone to keep their line highlighted.
  Each row shows rank and Elo, and an icon that opens the player's details, as does the name at the end of a line.

- [#152](https://github.com/miltronius/toegg-elo/pull/152) [`d8eb78e`](https://github.com/miltronius/toegg-elo/commit/d8eb78e6997e6dcf3cc8ac97756e2281a6894a3c) Thanks [@miltronius](https://github.com/miltronius)! - Date fields have a calendar, and editing one no longer moves the other digits.
  `DateField.tsx` replaces the masked inputs in the banner, season and player forms; the text helpers moved from `banners.ts` to `lib/swissDate.ts`.

- [#152](https://github.com/miltronius/toegg-elo/pull/152) [`d8eb78e`](https://github.com/miltronius/toegg-elo/commit/d8eb78e6997e6dcf3cc8ac97756e2281a6894a3c) Thanks [@miltronius](https://github.com/miltronius)! - Admins can delete and restore players.
  New "Players" list in the Admin tab. A player without matches is removed for good; one with matches is flagged (`players.deleted_at`), so history, past seasons and everyone else's ratings stay. Deleted players leave the pickers, the ballot and the all-time table, and carry a "Deleted" badge in their player details. The Leaderboard graphs hide them behind a "Hide deleted players" switch (on by default); switched off, their lines end at the deletion date, which an admin can move back to their last game at most. Lines in both graphs now start at a player's first match rather than at the league's first day. The list shows everyone's last game and sorts by it. Needs `20261215_soft_delete_players.sql` (`delete_player`, `restore_player`, `set_player_deletion_date`), which also stops a `user` from adding a player with a custom Elo or record.

- [#151](https://github.com/miltronius/toegg-elo/pull/151) [`76bb1f7`](https://github.com/miltronius/toegg-elo/commit/76bb1f743f65a2ad813f07a6d1ebf6b191ba2131) Thanks [@miltronius](https://github.com/miltronius)! - Filter the Timeline and Match History by player, and History by season too
  Picking several players shows the matches all of them played in (partners or opponents). `lib/matchFilter.ts` holds the rule; the Timeline filters its finished day sections, so ranks and podiums stay the league's.

- [#155](https://github.com/miltronius/toegg-elo/pull/155) [`79470c1`](https://github.com/miltronius/toegg-elo/commit/79470c1d83ab8a97402cd29739fba57b2c27b880) Thanks [@miltronius](https://github.com/miltronius)! - Player pickers list you first, with a "you" badge.

### Patch Changes

- [#152](https://github.com/miltronius/toegg-elo/pull/152) [`d8eb78e`](https://github.com/miltronius/toegg-elo/commit/d8eb78e6997e6dcf3cc8ac97756e2281a6894a3c) Thanks [@miltronius](https://github.com/miltronius)! - The Elo chart's tooltip follows the dark theme.

- [#152](https://github.com/miltronius/toegg-elo/pull/152) [`d8eb78e`](https://github.com/miltronius/toegg-elo/commit/d8eb78e6997e6dcf3cc8ac97756e2281a6894a3c) Thanks [@miltronius](https://github.com/miltronius)! - The Leaderboard graphs react to the mouse much faster.
  Hovering a name took 100-400ms in production on staging's data (up to a second in dev): every render rebuilt all three graphs, formatted a date per history row with `toLocaleDateString`, and searched every snapshot for each bump-chart dot. The Leaderboard now caches its derived data, reuses one `Intl.DateTimeFormat` and indexes snapshots per player.

- [#142](https://github.com/miltronius/toegg-elo/pull/142) [`11dc7fc`](https://github.com/miltronius/toegg-elo/commit/11dc7fc3effc738d71e93fcb9c60879ae1c06816) Thanks [@miltronius](https://github.com/miltronius)! - Fix the newest matches showing no rating changes in History and on the leaderboard.
  Reads of `elo_history`, `matches`, `player_season_stats` and `player_achievements` now page through Supabase's 1000-row response cap (`fetchAllRows`), which had silently dropped the newest rows. `calculate-elo` also checks every write and rolls back a half-recorded match instead of reporting success.

- [#155](https://github.com/miltronius/toegg-elo/pull/155) [`79470c1`](https://github.com/miltronius/toegg-elo/commit/79470c1d83ab8a97402cd29739fba57b2c27b880) Thanks [@miltronius](https://github.com/miltronius)! - Results are written 3:1 instead of 3-1.

- [#144](https://github.com/miltronius/toegg-elo/pull/144) [`fb70ae6`](https://github.com/miltronius/toegg-elo/commit/fb70ae6848204d95136725ea1470b52540aa9ba8) Thanks [@miltronius](https://github.com/miltronius)! - Season Awards: players with equal votes now share a place in the results.
  `awardStandings` takes the player list and gives each nominee a competition rank (1, 1, 3). Ties are ordered by name instead of player id, in the results banner too.

- [#163](https://github.com/miltronius/toegg-elo/pull/163) [`aea0f46`](https://github.com/miltronius/toegg-elo/commit/aea0f46120f865a5e6636530b56243890b4ce2c0) Thanks [@miltronius](https://github.com/miltronius)! - Viewers see the players' anonymous names instead of custom team names.
  Team names can contain real names, so `20261231_close_direct_writes.sql` lets only `user` and `admin` read `team_names`. It also drops the policies that let a `user` insert `matches` and `elo_history` rows or change existing `player_achievements` directly.

## 1.14.0 (2026-10-31)

### Minor Changes
- Compare your achievements with other players in the Achievements overview
- Add the Democracy! achievement

### Patch Changes
- Timeline: show achievements earned on days without games
- Season Awards: a shinier vote prompt

## 1.13.0 (2026-10-02)

### Minor Changes

- Add Achievement categories
- Add Season Awards
- Add a table of contents to the Timeline

## 1.12.0 (2026-09-30)

### Minor Changes

- [#131](https://github.com/miltronius/toegg-elo/pull/131) - Season achievements: earn On the Board, a podium or top-ten finish and In the Green again every season
- repeated ones show as ×N.

## 1.11.0 (2026-09-27)

### Minor Changes

- [#129](https://github.com/miltronius/toegg-elo/pull/129) - Claim your player: Users can now link a player to their account, which highlights that player for their user. 
- Adds the "That's Me!" achievement.

## 1.10.0 (2026-09-27)

### Minor Changes

- [#127](https://github.com/miltronius/toegg-elo/pull/127) - Add Changelog
- [#125](https://github.com/miltronius/toegg-elo/pull/125) - Goal achievements: Flawless Victory, Fatality, and tiers for goals scored - alone and with a partner

  Empty goal fields count 10 for the game's winner and 0 for its loser; the shutouts need both scores typed in.

- [#124](https://github.com/miltronius/toegg-elo/pull/124) - 🏅 Ranked badge: players with 3+ games in a season are marked on the leaderboard, which can now show all, played or ranked players

## 1.9.0 (2026-09-16)

### Minor Changes

- [#111](https://github.com/miltronius/toegg-elo/pull/111) - A series is now rated on its margin: winning 2:1 counts like a 1:0, so winning a series never costs you rating

  Replaces summing per-game results. Season 4 was re-rated under the new model.

- [#116](https://github.com/miltronius/toegg-elo/pull/116) - Easter egg: grab the announcement banner and scratch it like a record 🎧

### Patch Changes

- [#114](https://github.com/miltronius/toegg-elo/pull/114) - Fixed the order of the team rankings
- [#112](https://github.com/miltronius/toegg-elo/pull/112) - Only players and admins can record matches

  The calculate-elo function now checks the caller's role itself; also closed database policies that let anonymous callers delete data.

## 1.8.0 (2026-08-03)

### Minor Changes

- [#109](https://github.com/miltronius/toegg-elo/pull/109) - Record a whole series (e.g. 2:1) instead of a single result, with optional goal scores per game

  Also introduces partner weighting: your partner's rating now counts towards your expected result (default 0.25, set per season).

- [#105](https://github.com/miltronius/toegg-elo/pull/105) - Scrolling announcement banner, a new-season announcement, and a type-to-search player picker
- [#105](https://github.com/miltronius/toegg-elo/pull/105) - Better leaderboard filters

### Patch Changes

- [#108](https://github.com/miltronius/toegg-elo/pull/108) - Fixed the achievements layout in the Win95 theme

## 1.7.0 (2026-07-16)

### Minor Changes

- [#102](https://github.com/miltronius/toegg-elo/pull/102) - Relationships: a network of who plays with and against whom, in 2D or 3D

## 1.6.0 (2026-06-28)

### Minor Changes

- [#97](https://github.com/miltronius/toegg-elo/pull/97) - See each team's chance of winning while entering a match
- [#99](https://github.com/miltronius/toegg-elo/pull/99) - Season stats: game days

## 1.5.0 (2026-06-08)

### Minor Changes

- [#94](https://github.com/miltronius/toegg-elo/pull/94) - The app is now available in German 🇨🇭

## 1.4.0 (2026-06-04)

### Minor Changes

- [#92](https://github.com/miltronius/toegg-elo/pull/92) - Live updates: the dashboard refreshes when someone else records a match, plus faster loading and 2 new achievements
- [#82](https://github.com/miltronius/toegg-elo/pull/82) - Season stats: headline numbers for each season
- [#87](https://github.com/miltronius/toegg-elo/pull/87) - Lose streaks, and more season statistics
- [#89](https://github.com/miltronius/toegg-elo/pull/89) - A daily activity heatmap for the season

### Patch Changes

- [#82](https://github.com/miltronius/toegg-elo/pull/82) - Fixed achievements that were unlocked wrongly

## 1.3.0 (2026-05-30)

### Minor Changes

- [#70](https://github.com/miltronius/toegg-elo/pull/70) - Win streaks 🔥
- [#77](https://github.com/miltronius/toegg-elo/pull/77) - Player stats by weekday, and better graphs
- [#78](https://github.com/miltronius/toegg-elo/pull/78) - Anonymous names: logged-out visitors see a musician's name instead of the real one
- [#79](https://github.com/miltronius/toegg-elo/pull/79) - A new wave of achievements

### Patch Changes

- [#71](https://github.com/miltronius/toegg-elo/pull/71) - Fixed the leaderboard sorting, and the timeline ranking to match
- [#75](https://github.com/miltronius/toegg-elo/pull/75) - Players added later no longer show up in older seasons

## 1.2.0 (2026-04-27)

### Minor Changes

- [#61](https://github.com/miltronius/toegg-elo/pull/61) - Themes: light, dark and Windows 95 ☀️🌙🪟
- [#59](https://github.com/miltronius/toegg-elo/pull/59) - Seasons are highlighted in the all-time Elo graph, and the timeline shows ranking changes better

### Patch Changes

- [#59](https://github.com/miltronius/toegg-elo/pull/59) - Several Elo bugfixes

## 1.1.0 (2026-04-07)

### Minor Changes

- [#54](https://github.com/miltronius/toegg-elo/pull/54) - Achievement overview: see every achievement and who has unlocked it

### Patch Changes

- [#53](https://github.com/miltronius/toegg-elo/pull/53) - Fixed the Elo chart for seasons
- [#48](https://github.com/miltronius/toegg-elo/pull/48) - Admins can delete again, and achievement dates are correct

## 1.0.0 (2026-04-04)

### Minor Changes

- [#43](https://github.com/miltronius/toegg-elo/pull/43) - Seasons: everyone starts each season at 1500 Elo
- [#40](https://github.com/miltronius/toegg-elo/pull/40) - Achievements 🏆
- [#41](https://github.com/miltronius/toegg-elo/pull/41) - More achievements

## 0.6.0 (2026-04-01)

### Minor Changes

- [#36](https://github.com/miltronius/toegg-elo/pull/36) - Top friends and enemies on each player's page

## 0.5.0 (2026-03-22)

### Minor Changes

- [#27](https://github.com/miltronius/toegg-elo/pull/27) - Teams: stats for every pair that has played together, with optional team names and colours

## 0.4.0 (2026-03-20)

### Minor Changes

- [#16](https://github.com/miltronius/toegg-elo/pull/16) - One Elo chart with every player on it
- [#18](https://github.com/miltronius/toegg-elo/pull/18) - Player graphs per date or per game
- [#14](https://github.com/miltronius/toegg-elo/pull/14) - Rainbow colours for the ranking chart
- [#23](https://github.com/miltronius/toegg-elo/pull/23) - Sign in with a magic link - no password needed
- [#20](https://github.com/miltronius/toegg-elo/pull/20) - A nicer login screen

### Patch Changes

- [#25](https://github.com/miltronius/toegg-elo/pull/25) - Delete buttons are hidden unless you're allowed to use them

## 0.3.0 (2026-03-11)

### Minor Changes

- [#12](https://github.com/miltronius/toegg-elo/pull/12) - Accounts and roles: viewers can look, players can record matches, admins manage everything

## 0.2.0 (2026-03-03)

### Minor Changes

- Ranking chart: see how the leaderboard positions changed over time
- The Elo graph marks the 1500 starting line

## 0.1.0 (2026-02-04)

### Minor Changes

- First version: record 2v2 matches, an Elo leaderboard, and match history with the calculation behind each result
