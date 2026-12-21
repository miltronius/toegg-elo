import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import clsx from "clsx";
import {
  Match,
  Player,
  EloHistory,
  Season,
  PlayerSeasonStats,
} from "../lib/supabase";
import { DATE_LOCALE } from "../lib/i18n";
import { filterMatches } from "../lib/matchFilter";
import { PlayerFilter } from "./PlayerFilter";

interface MatchHistoryProps {
  matches: Match[];
  players: Player[];
  eloHistory: Map<string, EloHistory[]>;
  seasons?: Season[];
  playerSeasonStats?: PlayerSeasonStats[];
  isAdmin?: boolean;
  onDeleteMatch?: (matchId: string) => Promise<void>;
}

export function MatchHistory({
  matches,
  players,
  eloHistory,
  seasons = [],
  playerSeasonStats = [],
  isAdmin = false,
  onDeleteMatch,
}: MatchHistoryProps) {
  const { t } = useTranslation();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const PAGE_SIZE = 20;
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const playerMap = new Map(players.map((p) => [p.id, p]));
  const seasonMap = new Map(seasons.map((s) => [s.id, s]));
  const seasonsNewestFirst = [...seasons].sort((a, b) => b.number - a.number);

  const [filterPlayerIds, setFilterPlayerIds] = useState<string[]>([]);
  const [filterSeasonId, setFilterSeasonId] = useState<string | null>(null);
  const isFiltered = filterPlayerIds.length > 0 || filterSeasonId !== null;
  // A new filter starts from the first page again.
  const changeFilter = (apply: () => void) => {
    apply();
    setVisibleCount(PAGE_SIZE);
  };

  const filteredMatches = useMemo(
    () => filterMatches(matches, filterPlayerIds, filterSeasonId),
    [matches, filterPlayerIds, filterSeasonId],
  );
  const visibleMatches = filteredMatches.slice(0, visibleCount);
  const hasMore = filteredMatches.length > visibleCount;
  // Only the newest match overall can be deleted (later ratings chain on it),
  // which under a filter isn't necessarily the first one shown.
  const latestMatchId = matches[0]?.id;

  const seasonStatsMap = new Map(
    playerSeasonStats.map((s) => [
      `${s.player_id}-${s.season_id}`,
      s.elo_at_start,
    ]),
  );
  const getSeasonStartAlltimeElo = (
    playerId: string,
    seasonId: string,
  ): number | null => seasonStatsMap.get(`${playerId}-${seasonId}`) ?? null;

  return (
    <div className="card">
      <div className="flex items-start justify-between flex-wrap gap-2.5 mb-4">
        <h2 className="m-0">{t("matchHistory.title")}</h2>
        {matches.length > 0 && (
          <div className="history-filters">
            {seasons.length > 0 && (
              <select
                className="season-select"
                aria-label={t("matchHistory.seasonFilter")}
                value={filterSeasonId ?? ""}
                onChange={(e) =>
                  changeFilter(() => setFilterSeasonId(e.target.value || null))
                }
              >
                <option value="">{t("matchHistory.allSeasons")}</option>
                {seasonsNewestFirst.map((s) => (
                  <option key={s.id} value={s.id}>
                    S{s.number} · {s.name}
                  </option>
                ))}
              </select>
            )}
            <PlayerFilter
              players={players}
              value={filterPlayerIds}
              onChange={(ids) => changeFilter(() => setFilterPlayerIds(ids))}
            />
          </div>
        )}
      </div>
      {isFiltered && matches.length > 0 && (
        <p className="filter-count">
          {t("matchHistory.filteredCount", {
            count: filteredMatches.length,
            total: matches.length,
          })}
        </p>
      )}
      {matches.length === 0 ? (
        <p className="text-center py-12 px-4 text-text-light text-[0.95rem]">
          {t("matchHistory.empty")}
        </p>
      ) : filteredMatches.length === 0 ? (
        <p className="text-center py-12 px-4 text-text-light text-[0.95rem]">
          {t("matchHistory.noFilterMatch")}
        </p>
      ) : (
        <div className="flex flex-col gap-6">
          {visibleMatches.map((match) => {
            const teamA1 = playerMap.get(match.team_a_player_1_id);
            const teamA2 = playerMap.get(match.team_a_player_2_id);
            const teamB1 = playerMap.get(match.team_b_player_1_id);
            const teamB2 = playerMap.get(match.team_b_player_2_id);

            const teamAWon = match.winning_team === "A";

            const getEloChange = (playerId: string) => {
              const playerHistory = eloHistory.get(playerId) || [];
              return playerHistory.find((h) => h.match_id === match.id);
            };

            const renderPlayerEloDetails = (
              playerId: string,
              playerName: string | undefined,
            ) => {
              const history = getEloChange(playerId);
              if (!history) return null;

              const seasonStartAlltime = match.season_id
                ? getSeasonStartAlltimeElo(playerId, match.season_id)
                : null;

              const eloBefore =
                seasonStartAlltime !== null
                  ? 1500 + (history.elo_before - seasonStartAlltime)
                  : history.elo_before;
              const eloAfter =
                seasonStartAlltime !== null
                  ? 1500 + (history.elo_after - seasonStartAlltime)
                  : history.elo_after;

              const change = eloAfter - eloBefore;
              const changePercent = ((change / eloBefore) * 100).toFixed(1);

              return (
                <div className="flex items-center gap-3 text-[0.9rem] px-2 py-1.5 rounded bg-white/40">
                  <span className="font-medium min-w-25">{playerName}</span>
                  <span className="text-text-light text-[0.85rem]">
                    {eloBefore}
                  </span>
                  <span className="text-text-light font-light">→</span>
                  <span
                    className={clsx(
                      "font-semibold min-w-11.25",
                      change > 0 ? "text-success" : "text-error",
                    )}
                  >
                    {eloAfter}
                  </span>
                  <span
                    className={clsx(
                      "text-[0.8rem] px-2 py-1 rounded font-medium",
                      change > 0
                        ? "text-success bg-success/10"
                        : "text-error bg-error/10",
                    )}
                  >
                    {change > 0 ? "+" : ""}
                    {change} ({changePercent}%)
                  </span>
                </div>
              );
            };

            const season = match.season_id
              ? seasonMap.get(match.season_id)
              : undefined;

            return (
              <div
                key={match.id}
                className="bg-bg border border-border rounded-lg p-6 transition-all hover:shadow-md"
              >
                <div className="flex items-center gap-6 mb-4 max-sm:flex-col max-sm:gap-4">
                  <div
                    className={clsx(
                      "flex-1 p-4 rounded-md border-2",
                      teamAWon
                        ? "bg-success-light border-success"
                        : "bg-error-light border-error opacity-70",
                    )}
                  >
                    <div className="font-semibold mb-3 text-text">
                      {t("matchHistory.teamA")} {teamAWon && "✓"}
                    </div>
                    <div className="flex flex-col gap-2">
                      {renderPlayerEloDetails(
                        match.team_a_player_1_id,
                        teamA1?.name,
                      )}
                      {renderPlayerEloDetails(
                        match.team_a_player_2_id,
                        teamA2?.name,
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col items-center justify-center gap-1 w-20 shrink-0 max-sm:w-full">
                    {/* Legacy matches predate series recording and have no
                        tally worth showing - they render exactly as before. */}
                    {match.games ? (
                      <>
                        <div className="font-bold text-lg tabular-nums text-text">
                          {match.team_a_games} - {match.team_b_games}
                        </div>
                        <div className="text-[0.7rem] font-semibold text-text-light">
                          {t("matchHistory.vs")}
                        </div>
                        {match.games.some(
                          (g) => g.a !== null && g.b !== null,
                        ) && (
                          <ol className="list-none p-0 m-0 mt-1 flex flex-col gap-0.5 text-[0.7rem] tabular-nums text-text-light">
                            {match.games.map((game, gameIndex) =>
                              game.a === null || game.b === null ? null : (
                                <li key={gameIndex}>
                                  {game.a} - {game.b}
                                </li>
                              ),
                            )}
                          </ol>
                        )}
                      </>
                    ) : (
                      <div className="font-semibold text-text-light">
                        {t("matchHistory.vs")}
                      </div>
                    )}
                  </div>

                  <div
                    className={clsx(
                      "flex-1 p-4 rounded-md border-2",
                      !teamAWon
                        ? "bg-success-light border-success"
                        : "bg-error-light border-error opacity-70",
                    )}
                  >
                    <div className="font-semibold mb-3 text-text">
                      {t("matchHistory.teamB")} {!teamAWon && "✓"}
                    </div>
                    <div className="flex flex-col gap-2">
                      {renderPlayerEloDetails(
                        match.team_b_player_1_id,
                        teamB1?.name,
                      )}
                      {renderPlayerEloDetails(
                        match.team_b_player_2_id,
                        teamB2?.name,
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex justify-between items-center mt-4 pt-4 border-t border-border-light">
                  <div className="text-[0.85rem] text-text-light text-right">
                    {new Date(match.created_at).toLocaleString(DATE_LOCALE, {
                      day: "2-digit",
                      month: "2-digit",
                      year: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </div>
                  {season && (
                    <div className="match-season-badge">S{season.number}</div>
                  )}
                  {isAdmin && onDeleteMatch && match.id === latestMatchId && (
                    <button
                      className="btn-danger btn-small"
                      disabled={deletingId === match.id}
                      onClick={async () => {
                        if (!confirm(t("matchHistory.confirmDelete"))) return;
                        setDeletingId(match.id);
                        try {
                          await onDeleteMatch(match.id);
                        } finally {
                          setDeletingId(null);
                        }
                      }}
                    >
                      {deletingId === match.id
                        ? t("matchHistory.deleting")
                        : t("matchHistory.delete")}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {hasMore && (
            <div className="flex justify-center">
              <button
                className="btn-secondary"
                onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
              >
                {t("matchHistory.showMore")}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
