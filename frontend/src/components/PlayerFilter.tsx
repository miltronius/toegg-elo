import { useTranslation } from "react-i18next";
import type { Player } from "../lib/supabase";
import { MAX_FILTER_PLAYERS } from "../lib/matchFilter";
import { PlayerAutocomplete } from "./PlayerAutocomplete";

interface PlayerFilterProps {
  players: Player[];
  /** Picked player ids, in the order they were picked. */
  value: string[];
  onChange: (playerIds: string[]) => void;
}

/**
 * Multi-player filter for the Timeline and Match History: a compact picker
 * that adds a player, and a removable chip per picked one. Matches must have
 * all picked players in them (see `lib/matchFilter.ts`), so the hint under
 * the chips says so once there are two.
 */
export function PlayerFilter({ players, value, onChange }: PlayerFilterProps) {
  const { t } = useTranslation();
  const byId = new Map(players.map((p) => [p.id, p]));
  const full = value.length >= MAX_FILTER_PLAYERS;

  return (
    <div className="player-filter">
      <PlayerAutocomplete
        compact
        players={players}
        value=""
        onChange={(id) => {
          if (id && !value.includes(id)) onChange([...value, id]);
        }}
        excludeIds={value}
        disabled={full}
        placeholder={
          value.length === 0
            ? t("playerFilter.placeholder")
            : t("playerFilter.addPlayer")
        }
      />
      {value.length > 0 && (
        <ul className="player-filter-chips" aria-label={t("playerFilter.selected")}>
          {value.map((id) => {
            const name = byId.get(id)?.name ?? "?";
            return (
              <li key={id} className="player-filter-chip">
                <span>{name}</span>
                <button
                  type="button"
                  aria-label={t("playerFilter.remove", { name })}
                  onClick={() => onChange(value.filter((v) => v !== id))}
                >
                  ✕
                </button>
              </li>
            );
          })}
          {value.length > 1 && (
            <li className="player-filter-hint">{t("playerFilter.allOf")}</li>
          )}
          {value.length > 1 && (
            <li>
              <button
                type="button"
                className="player-filter-clear"
                onClick={() => onChange([])}
              >
                {t("playerFilter.clear")}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
