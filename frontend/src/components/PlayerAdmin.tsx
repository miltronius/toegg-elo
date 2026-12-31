import { Fragment, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  deletePlayer,
  restorePlayer,
  setPlayerDeletionDate,
  type Match,
  type Player,
} from "../lib/supabase";
import { useAuth } from "../contexts/AuthContext";
import { dayAfterLastGame, isDeleted, parseDeletionDate } from "../lib/deletedPlayers";
import { linkErrorKey } from "../lib/playerLinking";
import { comparePlayerNames } from "../lib/playerSearch";
import { SWISS_DATE_FORMAT, toSwissDate } from "../lib/swissDate";
import { matchesSearch, type TableSort } from "../lib/tableSort";
import { AdminCard } from "./AdminCard";
import { FilterToggle, SortableTh, TableSearch } from "./AdminTable";
import { ClaimedMarker } from "./ClaimedMarker";
import { DateField } from "./DateField";

interface PlayerAdminProps {
  players: Player[];
  /** Every match: whether a player has one decides what Delete does, the last one how early it may be dated. */
  matches: Match[];
  onChanged: () => void;
}

type SortKey = "name" | "matches" | "lastGame" | "added" | "deleted";
const STATUSES = ["all", "active", "deleted"] as const;
type Status = (typeof STATUSES)[number];

const NONE = <span aria-hidden="true">–</span>;

const formatDate = (iso: string | null | undefined) => (iso ? toSwissDate(new Date(iso)) : null);

const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) : 0);

/** On a phone the table scrolls sideways, and Save would start outside the view. */
const bringIntoView = (form: HTMLFormElement | null) =>
  form?.scrollIntoView?.({ block: "nearest", inline: "nearest" });

/**
 * The Admin tab's player list. Delete removes a player nobody has played with
 * for good, and flags one who has matches, which Restore undoes; the confirm
 * says which of the two it will be. delete_player checks the matches again, so
 * one recorded since this list was loaded is refused rather than lost.
 *
 * A deleted player's date can be moved, back to their last game at most: it's
 * where their graph lines end, and someone is often deleted well after they left.
 */
export function PlayerAdmin({ players, matches, onChanged }: PlayerAdminProps) {
  const { t } = useTranslation();
  const { myPlayerId, refreshMyPlayer } = useAuth();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ playerId: string; text: string } | null>(null);
  const [editing, setEditing] = useState<{
    playerId: string;
    text: string;
    /** When the field was opened: today, the latest day it offers. */
    openedAt: number;
  } | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<Status>("all");
  const [sort, setSort] = useState<TableSort<SortKey>>({ key: "name", dir: "asc" });

  const { matchCounts, lastGames } = useMemo(() => {
    const counts = new Map<string, number>();
    const last = new Map<string, string>();
    for (const m of matches) {
      for (const id of [
        m.team_a_player_1_id,
        m.team_a_player_2_id,
        m.team_b_player_1_id,
        m.team_b_player_2_id,
      ]) {
        counts.set(id, (counts.get(id) ?? 0) + 1);
        if (time(m.created_at) > time(last.get(id))) last.set(id, m.created_at);
      }
    }
    return { matchCounts: counts, lastGames: last };
  }, [matches]);

  const rows = useMemo(() => {
    const compare: Record<SortKey, (a: Player, b: Player) => number> = {
      name: comparePlayerNames,
      matches: (a, b) => (matchCounts.get(a.id) ?? 0) - (matchCounts.get(b.id) ?? 0),
      lastGame: (a, b) => time(lastGames.get(a.id)) - time(lastGames.get(b.id)),
      added: (a, b) => time(a.created_at) - time(b.created_at),
      deleted: (a, b) => time(a.deleted_at) - time(b.deleted_at),
    };
    const sign = sort.dir === "asc" ? 1 : -1;
    // Deleted players stay below the others in any order but their own column's,
    // where it's the active ones who have nothing to sort by.
    const last = (p: Player) => Number(isDeleted(p) !== (sort.key === "deleted"));
    return players
      .filter((p) => status === "all" || isDeleted(p) === (status === "deleted"))
      .filter((p) => matchesSearch(search, [p.name]))
      .sort(
        (a, b) =>
          last(a) - last(b) || sign * compare[sort.key](a, b) || comparePlayerNames(a, b),
      );
  }, [players, matchCounts, lastGames, search, status, sort]);

  const run = async (player: Player, action: () => Promise<void>) => {
    setBusy(player.id);
    setError(null);
    try {
      await action();
      setEditing(null);
    } catch (e) {
      setError({ playerId: player.id, text: t(linkErrorKey(e) ?? "playerAdmin.error") });
    } finally {
      setBusy(null);
      // After a refusal too: it means this list was out of date.
      onChanged();
    }
  };

  const handleDelete = (player: Player) => {
    const permanently = !matchCounts.has(player.id);
    const question = permanently ? "playerAdmin.confirmRemove" : "playerAdmin.confirmDelete";
    if (!confirm(t(question, { name: player.name }))) return;
    void run(player, async () => {
      await deletePlayer(player.id, permanently);
      // Removing the player removes the link to them as well.
      if (permanently && player.id === myPlayerId) await refreshMyPlayer();
    });
  };

  const closeEditor = () => {
    setEditing(null);
    setError(null);
  };

  const saveDate = (player: Player, text: string) => {
    if (text === formatDate(player.deleted_at)) {
      closeEditor();
      return;
    }
    const lastGame = lastGames.get(player.id);
    const parsed = parseDeletionDate(text, Date.now(), lastGame);
    if (parsed.kind !== "ok") {
      const key = {
        invalid: "dateInvalid",
        future: "dateInFuture",
        before_last_game: "dateBeforeLastGame",
      }[parsed.kind];
      const details = {
        name: player.name,
        date: formatDate(lastGame),
        format: SWISS_DATE_FORMAT,
      };
      setError({ playerId: player.id, text: t(`playerAdmin.${key}`, details) });
      return;
    }
    void run(player, () => setPlayerDeletionDate(player.id, parsed.iso));
  };

  const renderDeletedOn = (player: Player) => {
    const date = formatDate(player.deleted_at);
    if (date === null) return NONE;
    if (editing?.playerId !== player.id) {
      return (
        <button
          type="button"
          className="admin-date-btn"
          disabled={busy !== null}
          aria-label={t("playerAdmin.editDate", { name: player.name })}
          title={t("playerAdmin.editDate", { name: player.name })}
          onClick={() => {
            setError(null);
            setEditing({ playerId: player.id, text: date, openedAt: Date.now() });
          }}
        >
          {date} <span aria-hidden="true">✎</span>
        </button>
      );
    }
    const lastGame = lastGames.get(player.id);
    return (
      <form
        ref={bringIntoView}
        className="flex items-center gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          saveDate(player, editing.text);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") closeEditor();
        }}
      >
        <DateField
          compact
          defaultOpen
          label={t("playerAdmin.dateLabel", { name: player.name })}
          value={editing.text}
          onChange={(text) => setEditing({ ...editing, text })}
          min={lastGame ? new Date(lastGame) : undefined}
          max={new Date(editing.openedAt)}
          shortcuts={
            lastGame
              ? [
                  {
                    label: t("playerAdmin.afterLastGame"),
                    date: dayAfterLastGame(lastGame, editing.openedAt),
                  },
                ]
              : []
          }
          disabled={busy !== null}
        />
        <button
          type="submit"
          className="btn-small"
          disabled={busy !== null}
          aria-label={t("playerAdmin.saveDate")}
        >
          ✓
        </button>
        <button
          type="button"
          className="btn-small btn-cancel"
          disabled={busy !== null}
          aria-label={t("playerAdmin.cancelDate")}
          onClick={closeEditor}
        >
          ✕
        </button>
      </form>
    );
  };

  const alert = error && (
    <div
      role="alert"
      className="bg-error-light text-error px-4 py-3 rounded-md text-sm border-l-4 border-error"
    >
      {error.text}
    </div>
  );
  // Next to the player it's about, or on top if they're no longer listed.
  const alertInRow = error !== null && rows.some((p) => p.id === error.playerId);
  const th = { sort, onSort: setSort };

  return (
    <AdminCard id="players" title={t("playerAdmin.title")}>
      <p className="text-text-light text-[0.85rem]">{t("playerAdmin.hint")}</p>
      {alert && !alertInRow && <div className="mt-4">{alert}</div>}
      <div className="admin-table-filters">
        <TableSearch value={search} onChange={setSearch} label={t("playerAdmin.search")} />
        <FilterToggle
          label={t("playerAdmin.statusLabel")}
          options={STATUSES.map((value) => ({ value, label: t(`playerAdmin.status.${value}`) }))}
          value={status}
          onChange={setStatus}
        />
      </div>
      <div className="overflow-x-auto">
        <table className="admin-table">
          <thead>
            <tr>
              <SortableTh sortKey="name" {...th}>
                {t("playerAdmin.player")}
              </SortableTh>
              <SortableTh sortKey="matches" firstDir="desc" {...th}>
                {t("playerAdmin.matches")}
              </SortableTh>
              <SortableTh sortKey="lastGame" firstDir="desc" {...th}>
                {t("playerAdmin.lastGame")}
              </SortableTh>
              <SortableTh sortKey="added" firstDir="desc" className="max-sm:hidden" {...th}>
                {t("playerAdmin.added")}
              </SortableTh>
              <SortableTh sortKey="deleted" firstDir="desc" {...th}>
                {t("playerAdmin.deletedOn")}
              </SortableTh>
              <th aria-label={t("playerAdmin.actions")} />
            </tr>
          </thead>
          <tbody>
            {rows.map((player) => (
              <Fragment key={player.id}>
                <tr>
                  <td>
                    <span
                      className={`player-admin-name${isDeleted(player) ? " text-text-light" : ""}`}
                    >
                      {player.name}
                    </span>{" "}
                    <ClaimedMarker isLinked={player.is_linked} isMe={player.id === myPlayerId} />
                  </td>
                  <td>{matchCounts.get(player.id) ?? 0}</td>
                  <td className="text-text-light">{formatDate(lastGames.get(player.id)) ?? NONE}</td>
                  <td className="text-text-light max-sm:hidden">{formatDate(player.created_at)}</td>
                  <td className="text-text-light">{renderDeletedOn(player)}</td>
                  <td className="text-right">
                    {isDeleted(player) ? (
                      <button
                        className="btn-small"
                        disabled={busy !== null}
                        aria-label={t("playerAdmin.restoreLabel", { name: player.name })}
                        onClick={() => void run(player, () => restorePlayer(player.id))}
                      >
                        {t("playerAdmin.restore")}
                      </button>
                    ) : (
                      <button
                        className="btn-small btn-cancel"
                        disabled={busy !== null}
                        aria-label={t("playerAdmin.deleteLabel", { name: player.name })}
                        onClick={() => handleDelete(player)}
                      >
                        {t("playerAdmin.delete")}
                      </button>
                    )}
                  </td>
                </tr>
                {error?.playerId === player.id && (
                  <tr>
                    <td colSpan={6}>{alert}</td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length === 0 && (
        <p className="text-text-light text-[0.85rem] mt-4">{t("playerAdmin.noneMatch")}</p>
      )}
    </AdminCard>
  );
}
