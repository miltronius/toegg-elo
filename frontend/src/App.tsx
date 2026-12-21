import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getPlayers,
  getMatches,
  getAllEloHistory,
  getTeamNames,
  getTeamAvatars,
  getAllPlayerAchievements,
  getActiveSeason,
  getSeasons,
  getAllPlayerSeasonStats,
  getBanners,
  getSeasonAwardResults,
  getMyAwardVotes,
  getAwardTurnout,
  castAwardVote,
  recomputeAchievements,
  deleteMatch,
  Player,
  Match,
  EloHistory,
  TeamNameRow,
  TeamAvatarRow,
  Season,
  PlayerSeasonStats,
  Banner,
  AwardVote,
  AwardTurnout,
  AwardResult,
} from "./lib/supabase";
import type { PlayerAchievementRow } from "./lib/achievements";
import { DEFAULT_PARTNER_WEIGHT } from "./lib/elo";
import { useAuth } from "./contexts/AuthContext";
import { useTheme } from "./contexts/ThemeContext";
import { useToast } from "./contexts/ToastContext";
import { useRealtimeSync } from "./hooks/useRealtimeSync";
import { AuthScreen } from "./components/AuthScreen";
import { CreatePlayerModal } from "./components/PlayerModal";
import { MatchForm } from "./components/MatchForm";
import { Leaderboard } from "./components/Leaderboard";
import { MatchHistory } from "./components/MatchHistory";
import { PlayerDetail } from "./components/PlayerDetail";
import { UserManagement } from "./components/UserManagement";
import { BannerAdmin } from "./components/BannerAdmin";
import { SeasonOptionsAdmin } from "./components/SeasonOptionsAdmin";
import { SectionNav } from "./components/SectionNav";
import { MessageBanner } from "./components/MessageBanner";
import { ChangelogDialog } from "./components/ChangelogDialog";
import { APP_VERSION, RELEASES } from "./lib/appChangelog";
import { Teams } from "./components/Teams";
import { TeamDetail } from "./components/TeamDetail";
import { RelationshipGraph } from "./components/RelationshipGraph";
import { Achievements } from "./components/Achievements";
import { Timeline } from "./components/Timeline";
import { SeasonDialog } from "./components/SeasonDialog";
import { AwardVoteNudge } from "./components/AwardVoteNudge";
import { AwardBallotDialog } from "./components/AwardBallotDialog";
import { ballotAccess, isFirstPick } from "./lib/seasonAwards";
import { ThemeToggle } from "./components/ThemeToggle";
import { LanguageSwitcher } from "./components/LanguageSwitcher";
import { Win95Shell } from "./components/Win95Shell";
import {
  computeTeamStats,
  playersWithSeasonElo,
  TeamStats,
} from "./lib/teamUtils";
import { AppSkeleton } from "./components/AppSkeleton";
import "./App.css";

interface AppData {
  players: Player[];
  matches: Match[];
  eloHistory: Map<string, EloHistory[]>;
  teamNames: TeamNameRow[];
  teamAvatars: TeamAvatarRow[];
  allAchievementRows: PlayerAchievementRow[];
  activeSeason: Season | null;
  seasons: Season[];
  allPlayerSeasonStats: PlayerSeasonStats[];
  banners: Banner[];
  awardResults: AwardResult[];
}

// Single parallel fetch for everything the dashboard needs. Replaces the old
// per-player elo_history loop (N sequential round-trips) with one
// getAllEloHistory() call grouped client-side, and derives season stats from
// the all-seasons batch instead of a second filtered query.
async function fetchAppData(): Promise<AppData> {
  const [
    players,
    matches,
    teamNames,
    allAchievementRows,
    activeSeason,
    seasons,
    allPlayerSeasonStats,
    allHistory,
    banners,
    awardResults,
    teamAvatars,
  ] = await Promise.all([
    getPlayers(),
    getMatches(),
    getTeamNames(),
    getAllPlayerAchievements(),
    getActiveSeason(),
    getSeasons(),
    getAllPlayerSeasonStats(),
    getAllEloHistory(),
    getBanners(),
    // Like the banners, a missing table (frontend deployed before the #122
    // migration) shouldn't take the whole dashboard down.
    getSeasonAwardResults().catch((e: Error) => {
      console.warn("Could not load award results:", e.message);
      return [] as AwardResult[];
    }),
    // Same for team pictures (#148) before their migration.
    getTeamAvatars().catch((e: Error) => {
      console.warn("Could not load team avatars:", e.message);
      return [] as TeamAvatarRow[];
    }),
  ]);

  // Group the flat history by player. Pre-seed every known player so each has
  // an entry (matching the old loop), and ignore orphaned rows for unknown
  // players. getAllEloHistory() returns ascending; reverse each group to the
  // descending order the per-player query previously returned.
  const eloHistory = new Map<string, EloHistory[]>();
  for (const p of players) eloHistory.set(p.id, []);
  for (const entry of allHistory) {
    const list = eloHistory.get(entry.player_id);
    if (list) list.push(entry);
  }
  for (const list of eloHistory.values()) list.reverse();

  return {
    players,
    matches,
    eloHistory,
    teamNames,
    teamAvatars,
    allAchievementRows,
    activeSeason,
    seasons,
    allPlayerSeasonStats,
    banners,
    awardResults,
  };
}

// Stable empty fallbacks so prop identity doesn't churn before data loads.
const EMPTY_PLAYERS: Player[] = [];
const EMPTY_MATCHES: Match[] = [];
const EMPTY_TEAM_NAMES: TeamNameRow[] = [];
const EMPTY_TEAM_AVATARS: TeamAvatarRow[] = [];
const EMPTY_ACHIEVEMENTS: PlayerAchievementRow[] = [];
const EMPTY_SEASONS: Season[] = [];
const EMPTY_SEASON_STATS: PlayerSeasonStats[] = [];
const EMPTY_BANNERS: Banner[] = [];
const EMPTY_AWARD_RESULTS: AwardResult[] = [];
const EMPTY_AWARD_VOTES: AwardVote[] = [];

// The Admin tab's sections, for its list of contents, labelled with each
// card's own heading key.
const ADMIN_SECTIONS = [
  { id: "admin-users", labelKey: "userManagement.title" },
  { id: "admin-seasons", labelKey: "seasonDialog.seasonOptionsTitle" },
  { id: "admin-banners", labelKey: "bannerAdmin.title" },
] as const;
const EMPTY_ELO_HISTORY = new Map<string, EloHistory[]>();

function App() {
  const { user, role, myPlayerId, loading: authLoading, signOut } = useAuth();
  const { theme } = useTheme();
  const { showToast } = useToast();
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  // Single cached query for all dashboard data. Keyed by user/role because the
  // get_players RPC returns role-dependent names, so logging in/out refetches.
  const { data, isLoading, isFetching } = useQuery({
    queryKey: ["appData", user?.id ?? null, role],
    queryFn: fetchAppData,
    enabled: !authLoading,
  });

  // The caller's own ballot. A query of its own rather than part of appData:
  // only the nudge and the ballot read it, and a pick shouldn't refetch the
  // dashboard. RLS returns nobody else's votes, admins included.
  const { data: awardVotes = EMPTY_AWARD_VOTES, isSuccess: awardVotesLoaded } =
    useQuery({
      queryKey: ["awardVotes", user?.id ?? null],
      queryFn: getMyAwardVotes,
      enabled: !authLoading && Boolean(user) && Boolean(myPlayerId),
    });
  const [ballotSeasonId, setBallotSeasonId] = useState<string | null>(null);

  // Flash a colorful moving border under the header for 2s whenever data is
  // (re)loaded, so the user gets a clear "it really updated" signal.
  const [updatePulse, setUpdatePulse] = useState(false);
  const pulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pulseUpdate = () => {
    setUpdatePulse(true);
    if (pulseTimerRef.current) clearTimeout(pulseTimerRef.current);
    pulseTimerRef.current = setTimeout(() => setUpdatePulse(false), 2000);
  };
  useEffect(
    () => () => {
      if (pulseTimerRef.current) clearTimeout(pulseTimerRef.current);
    },
    [],
  );

  // Background refresh after a mutation - keeps the current UI on screen. The
  // self-vs-remote stamp lives in the data layer (markLocalMutation), set at the
  // start of each mutation so realtime echoes of our own writes don't toast us.
  const refresh = () => {
    pulseUpdate();
    return queryClient.invalidateQueries({ queryKey: ["appData"] });
  };

  // Push changes from other users: refetch the cache, toast, and flash the
  // update border on remote edits.
  useRealtimeSync({
    queryClient,
    onRemoteChange: () => {
      showToast(t("app.dataUpdated"));
      pulseUpdate();
    },
  });

  const players = data?.players ?? EMPTY_PLAYERS;
  const matches = data?.matches ?? EMPTY_MATCHES;
  const eloHistory = data?.eloHistory ?? EMPTY_ELO_HISTORY;
  const teamNames = data?.teamNames ?? EMPTY_TEAM_NAMES;
  const teamAvatars = data?.teamAvatars ?? EMPTY_TEAM_AVATARS;
  const allAchievementRows = data?.allAchievementRows ?? EMPTY_ACHIEVEMENTS;
  const activeSeason = data?.activeSeason ?? null;
  const seasons = data?.seasons ?? EMPTY_SEASONS;
  const allPlayerSeasonStats = data?.allPlayerSeasonStats ?? EMPTY_SEASON_STATS;
  const banners = data?.banners ?? EMPTY_BANNERS;
  const awardResults = data?.awardResults ?? EMPTY_AWARD_RESULTS;

  // `undefined` means "no explicit choice yet" → fall back to the active
  // season. A user choice (including `null` = all seasons) overrides it. This
  // derives the default during render instead of via an effect.
  const [selectedSeason, setSelectedSeason] = useState<
    Season | null | undefined
  >(undefined);
  const [selectedTeam, setSelectedTeam] = useState<TeamStats | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  // null = closed. `focus` is the release to scroll to (a release banner
  // passes its version); the header chip opens at the top.
  const [changelog, setChangelog] = useState<{ focus: string | null } | null>(
    null,
  );
  const openChangelog = useCallback(
    (version: string | null) => setChangelog({ focus: version }),
    [],
  );
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);
  const [playerDetailInitialTab, setPlayerDetailInitialTab] = useState<
    "stats" | "achievements"
  >("stats");
  const [activeTab, setActiveTab] = useState<
    | "leaderboard"
    | "history"
    | "match"
    | "users"
    | "teams"
    | "relationships"
    | "achievements"
    | "timeline"
  >("leaderboard");

  const canEdit = role === "user" || role === "admin";
  const isAdmin = role === "admin";
  const canSeeFullHistory = role === "user" || role === "admin";
  const visibleMatches = canSeeFullHistory ? matches : matches.slice(0, 5);

  const effectiveSeason =
    selectedSeason === undefined ? activeSeason : selectedSeason;

  // Always reflect the freshest player data (e.g. after an inline edit) by
  // deriving the open player from the loaded list rather than holding a copy.
  const selectedPlayer = selectedPlayerId
    ? (players.find((p) => p.id === selectedPlayerId) ?? null)
    : null;

  // Close auth modal on successful login; switch to timeline on first login.
  // This synchronizes UI state with the external auth system on login/logout.
  useEffect(() => {
    if (user) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- syncing UI to external auth state
      setAuthOpen(false);
      setActiveTab((prev) => (prev === "leaderboard" ? "timeline" : prev));
    } else {
      setActiveTab((prev) => (prev === "timeline" ? "leaderboard" : prev));
    }
  }, [user]);

  const allEloHistory = useMemo(
    () => Array.from(eloHistory.values()).flat(),
    [eloHistory],
  );

  // Season-normalized stats for the selected season, derived from the
  // all-seasons batch (no extra round-trip). Falls back to the active season
  // when "all seasons" is selected, matching the previous behavior.
  const playerSeasonStats = useMemo(() => {
    const targetId = (effectiveSeason ?? activeSeason)?.id;
    return targetId
      ? allPlayerSeasonStats.filter((s) => s.season_id === targetId)
      : EMPTY_SEASON_STATS;
  }, [allPlayerSeasonStats, effectiveSeason, activeSeason]);

  // A match is always recorded into - and rated against - the active season, so
  // the form's Elo has to come from there rather than from whichever season the
  // leaderboard happens to be showing. Same reason its k_factor and
  // partner_weight are read off `activeSeason`.
  const activeSeasonStats = useMemo(() => {
    const activeId = activeSeason?.id;
    return activeId
      ? allPlayerSeasonStats.filter((s) => s.season_id === activeId)
      : EMPTY_SEASON_STATS;
  }, [allPlayerSeasonStats, activeSeason]);

  const handleSeasonSelect = (season: Season | null) =>
    setSelectedSeason(season);

  const teams = useMemo(
    () => computeTeamStats(matches, players, teamNames, teamAvatars),
    [matches, players, teamNames, teamAvatars],
  );

  // The team dialog opens from the season-scoped Teams tab, so its player
  // cards must show the same season's ratings as the team's record.
  const teamDetailPlayers = useMemo(
    () => playersWithSeasonElo(players, effectiveSeason, playerSeasonStats),
    [players, effectiveSeason, playerSeasonStats],
  );

  // Turnout (counts only) for the seasons whose ballot can be open: the
  // running one and the one before it (open until two weeks into this one).
  // Picked without the clock, so it stays a pure render; the nudge decides
  // which of them are actually open. Only for accounts that can vote -
  // award_turnout refuses anyone else.
  const turnoutSeasonIds = useMemo(() => {
    if (ballotAccess({ role, myPlayerId }) !== "vote") return [];
    const newest = [...seasons].sort((a, b) => b.number - a.number).slice(0, 2);
    return newest.map((s) => s.id);
  }, [seasons, role, myPlayerId]);
  const awardTurnout = useQueries({
    queries: turnoutSeasonIds.map((id) => ({
      queryKey: ["awardTurnout", id],
      queryFn: () => getAwardTurnout(id),
    })),
    combine: (results) => {
      const byId: Partial<Record<string, AwardTurnout>> = {};
      results.forEach((r, i) => {
        if (r.data) byId[turnoutSeasonIds[i]] = r.data;
      });
      return byId;
    },
  });

  if (authLoading || isLoading) {
    return <AppSkeleton />;
  }

  const tabCls = (tab: typeof activeTab) =>
    `px-6 py-4 border-none bg-transparent cursor-pointer text-[0.95rem] font-medium border-b-[3px] transition-all whitespace-nowrap ${
      activeTab === tab
        ? "text-primary border-b-primary"
        : "text-text-light border-b-transparent hover:text-text hover:border-b-primary"
    }`;

  const ballotSeason = ballotSeasonId
    ? (seasons.find((s) => s.id === ballotSeasonId) ?? null)
    : null;
  const awardNudge = (
    <AwardVoteNudge
      seasons={seasons}
      votes={awardVotes}
      seasonStats={allPlayerSeasonStats}
      turnout={awardTurnout}
      onOpenBallot={setBallotSeasonId}
    />
  );

  const appContent = (
    <div className="min-h-screen flex flex-col">
      {isFetching && !isLoading && (
        <div
          className="app-refetch-bar"
          role="progressbar"
          aria-label={t("app.refreshing")}
        />
      )}
      <header className="bg-white border-b border-border px-8 py-6 flex justify-between items-center shadow-sm flex-wrap gap-3">
        <div className="flex items-baseline gap-2">
          <h1 className="text-[1.875rem] font-bold">{t("app.title")}</h1>
          <button
            type="button"
            className="version-chip"
            onClick={() => openChangelog(null)}
            title={t("changelog.open")}
          >
            v{APP_VERSION}
          </button>
        </div>
        <SeasonDialog
          activeSeason={activeSeason}
          isAdmin={isAdmin}
          onSeasonChanged={refresh}
          seasons={seasons}
          matches={matches}
          history={allEloHistory}
          players={players}
          achievements={allAchievementRows}
          awardResults={awardResults}
          awardNudge={awardNudge}
        />
        <div className="flex items-center gap-3">
          <ThemeToggle />
          <LanguageSwitcher />
          {canEdit && (
            <button className="btn-primary" onClick={() => setModalOpen(true)}>
              {t("app.newPlayer")}
            </button>
          )}
          <div className="flex items-center gap-2">
            {user ? (
              <>
                {myPlayerId && canEdit && (
                  <button
                    className="btn-secondary"
                    onClick={() => {
                      setPlayerDetailInitialTab("stats");
                      setSelectedPlayerId(myPlayerId);
                    }}
                  >
                    {t("linking.myProfile")}
                  </button>
                )}
                <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-bg-light border border-border text-text-light uppercase tracking-wide">
                  {role}
                </span>
                <button className="btn-secondary" onClick={signOut}>
                  {t("app.signOut")}
                </button>
              </>
            ) : (
              <button
                className="btn-secondary"
                onClick={() => setAuthOpen(true)}
              >
                {t("app.signIn")}
              </button>
            )}
          </div>
        </div>
      </header>
      <div
        className={`data-update-pulse${updatePulse ? " active" : ""}`}
        aria-hidden="true"
      />
      <MessageBanner
        banners={banners}
        seasons={seasons}
        awardResults={awardResults}
        players={players}
        signedIn={Boolean(user)}
        onOpenChangelog={openChangelog}
      />
      <nav className="flex gap-1 bg-white border-b border-border px-6 overflow-x-auto">
        {user && (
          <button
            className={tabCls("timeline")}
            onClick={() => setActiveTab("timeline")}
          >
            {t("tabs.timeline")}
          </button>
        )}
        <button
          className={tabCls("leaderboard")}
          onClick={() => setActiveTab("leaderboard")}
        >
          {t("tabs.leaderboard")}
        </button>
        {user && (
          <button
            className={tabCls("teams")}
            onClick={() => setActiveTab("teams")}
          >
            {t("tabs.teams")}
          </button>
        )}
        {user && (
          <button
            className={tabCls("relationships")}
            onClick={() => setActiveTab("relationships")}
          >
            {t("tabs.relationships")}
          </button>
        )}
        {canEdit && (
          <button
            className={tabCls("match")}
            onClick={() => setActiveTab("match")}
          >
            {t("tabs.match")}
          </button>
        )}
        <button
          className={tabCls("history")}
          onClick={() => setActiveTab("history")}
        >
          {t("tabs.history")}
        </button>
        {canEdit && (
          <button
            className={tabCls("achievements")}
            onClick={() => setActiveTab("achievements")}
          >
            {t("tabs.achievements")}
          </button>
        )}
        {isAdmin && (
          <button
            className={tabCls("users")}
            onClick={() => setActiveTab("users")}
          >
            {t("tabs.admin")}
          </button>
        )}
      </nav>
      {/* The graph wants the whole viewport, so it opts out of the centred,
          max-width column every other tab uses. */}
      <main
        className={`flex-1 w-full ${
          activeTab === "relationships"
            ? "p-4"
            : "p-8 max-w-300 mx-auto"
        }`}
      >
        {activeTab === "leaderboard" && (
          <Leaderboard
            players={players}
            history={allEloHistory}
            seasons={seasons}
            selectedSeason={effectiveSeason}
            onSeasonSelect={handleSeasonSelect}
            playerSeasonStats={playerSeasonStats}
            onPlayerClick={
              canEdit
                ? (player) => {
                    setPlayerDetailInitialTab("stats");
                    setSelectedPlayerId(player.id);
                  }
                : undefined
            }
          />
        )}
        {activeTab === "match" && canEdit && (
          <MatchForm
            players={players}
            onMatchRecorded={() => {
              refresh();
              setActiveTab("timeline");
            }}
            playerSeasonStats={activeSeasonStats}
            teamNames={teamNames}
            kFactor={activeSeason?.k_factor ?? 32}
            partnerWeight={activeSeason?.partner_weight ?? DEFAULT_PARTNER_WEIGHT}
            matches={matches}
          />
        )}
        {activeTab === "history" && (
          <MatchHistory
            matches={visibleMatches}
            players={players}
            eloHistory={eloHistory}
            seasons={seasons}
            playerSeasonStats={allPlayerSeasonStats}
            isAdmin={isAdmin}
            onDeleteMatch={async (matchId) => {
              await deleteMatch(matchId);
              await refresh();
            }}
          />
        )}
        {activeTab === "timeline" && (
          <Timeline
            players={players}
            matches={matches}
            eloHistory={eloHistory}
            allAchievementRows={allAchievementRows}
            seasons={seasons}
            awardNudge={awardNudge}
          />
        )}
        {activeTab === "teams" && (
          <Teams
            matches={matches}
            players={players}
            teamNames={teamNames}
            teamAvatars={teamAvatars}
            seasons={seasons}
            selectedSeason={effectiveSeason}
            onSeasonSelect={handleSeasonSelect}
            onTeamClick={setSelectedTeam}
            playerSeasonStats={playerSeasonStats}
          />
        )}
        {activeTab === "relationships" && user && (
          <RelationshipGraph
            matches={matches}
            players={players}
            seasons={seasons}
            onPlayerClick={(p) => {
              setSelectedPlayerId(p.id);
              setPlayerDetailInitialTab("stats");
            }}
            playerSeasonStats={allPlayerSeasonStats}
          />
        )}
        {activeTab === "achievements" && canEdit && (
          <Achievements
            players={players}
            matches={matches}
            allAchievementRows={allAchievementRows}
            eloHistory={allEloHistory}
            onSelectPlayer={
              canEdit
                ? (player) => {
                    setPlayerDetailInitialTab("achievements");
                    setSelectedPlayerId(player.id);
                  }
                : () => {}
            }
          />
        )}
        {activeTab === "users" && isAdmin && (
          <div className="with-section-nav">
            <SectionNav
              entries={ADMIN_SECTIONS.map((s) => ({ id: s.id, label: t(s.labelKey) }))}
              label={t("admin.contents")}
            />
            <div className="admin-sections">
              <section id="admin-users" tabIndex={-1} className="nav-section">
                <UserManagement
                  players={players}
                  onRecomputed={refresh}
                  onLinksChanged={refresh}
                />
              </section>
              <section id="admin-seasons" tabIndex={-1} className="nav-section">
                <SeasonOptionsAdmin seasons={seasons} onChanged={refresh} />
              </section>
              <section id="admin-banners" tabIndex={-1} className="nav-section">
                <BannerAdmin
                  banners={banners}
                  seasons={seasons}
                  awardResults={awardResults}
                  players={players}
                  onChanged={refresh}
                  appVersion={APP_VERSION}
                />
              </section>
            </div>
          </div>
        )}
      </main>
      {canEdit && (
        <CreatePlayerModal
          isOpen={modalOpen}
          onClose={() => setModalOpen(false)}
          onPlayerCreated={refresh}
          players={players}
        />
      )}
      {selectedPlayer && canEdit && (
        <PlayerDetail
          player={selectedPlayer}
          players={players}
          matches={matches}
          allAchievementRows={allAchievementRows}
          eloHistory={allEloHistory}
          seasons={seasons}
          selectedSeason={effectiveSeason}
          onSeasonSelect={handleSeasonSelect}
          playerSeasonStats={playerSeasonStats}
          initialTab={playerDetailInitialTab}
          onClose={() => setSelectedPlayerId(null)}
          onPlayerUpdated={() => {
            refresh();
            setSelectedPlayerId(null);
          }}
          onPlayerRefresh={refresh}
          onNavigate={(p) => setSelectedPlayerId(p.id)}
        />
      )}
      {selectedTeam && (
        <TeamDetail
          team={selectedTeam}
          players={teamDetailPlayers}
          allTeams={teams}
          canEdit={canEdit}
          onClose={() => setSelectedTeam(null)}
          onNamesUpdated={() => {
            refresh();
            setSelectedTeam(null);
          }}
          onRefresh={refresh}
        />
      )}
      {authOpen && <AuthScreen onClose={() => setAuthOpen(false)} />}
      {changelog && (
        <ChangelogDialog
          releases={RELEASES}
          focusVersion={changelog.focus}
          onClose={() => setChangelog(null)}
        />
      )}
      {/* Waits for the ballot to load, or it would open blank and read as "no picks". */}
      {ballotSeason && awardVotesLoaded && (
        <AwardBallotDialog
          season={ballotSeason}
          seasons={seasons}
          players={players}
          seasonStats={allPlayerSeasonStats}
          votes={awardVotes}
          turnout={awardTurnout[ballotSeason.id] ?? null}
          onCast={async (awardId, nomineeId) => {
            const firstPick = isFirstPick(awardVotes, ballotSeason.id, nomineeId);
            await castAwardVote(ballotSeason.id, awardId, nomineeId);
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: ["awardVotes"] }),
              queryClient.invalidateQueries({ queryKey: ["awardTurnout", ballotSeason.id] }),
            ]);
            // The first pick earned Democracy! (the RPC wrote it), and maybe a
            // meta with it; neither reaches the dashboard until a recompute
            // and refetch. Not awaited, so the pick doesn't wait on it.
            if (firstPick) void recomputeAchievements().then(refresh);
          }}
          onClose={() => setBallotSeasonId(null)}
        />
      )}
    </div>
  );

  return theme === "win95" ? <Win95Shell>{appContent}</Win95Shell> : appContent;
}

export default App;
