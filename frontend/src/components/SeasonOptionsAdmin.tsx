import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  closeAwardVoting,
  finalizeSeasonAwards,
  openAwardVoting,
  updateSeasonVotingSchedule,
  type Season,
} from "../lib/supabase";
import { nextSeasonOf } from "../lib/seasonAwards";
import { AdminCard } from "./AdminCard";
import { SeasonScheduleAdmin } from "./SeasonScheduleAdmin";

interface SeasonOptionsAdminProps {
  seasons: Season[];
  /** Refetch after a change, so every view sees the new window. */
  onChanged: () => void;
  /** Fixed clock for tests; live (ticking) when omitted. */
  now?: number;
}

// A ballot closing changes nothing in the DB, so no event would re-render us.
const TICK_MS = 60_000;

/**
 * The Admin tab's "Season options" card: one SeasonScheduleAdmin block for the
 * running season (planned end, award voting) and one for the previous season,
 * always - its ballot runs into the first two weeks of the next, "Count votes"
 * needs somewhere to live once it closes, and afterwards the block still says
 * where it stands ("Results are final", collapsed).
 */
export function SeasonOptionsAdmin({ seasons, onChanged, now: fixedNow }: SeasonOptionsAdminProps) {
  const { t } = useTranslation();
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    if (fixedNow !== undefined) return;
    const id = setInterval(() => setTick(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, [fixedNow]);
  const now = fixedNow ?? tick;
  const active = seasons.find((s) => s.is_active) ?? null;
  const previous = active ? (seasons.find((s) => s.number === active.number - 1) ?? null) : null;
  const managed = [
    ...(previous ? [previous] : []),
    ...(active ? [active] : []),
  ];

  return (
    <AdminCard id="seasons" title={t("seasonDialog.seasonOptionsTitle")}>
      <p className="text-text-light text-[0.85rem] mb-4">
        {t("seasonDialog.seasonOptionsHint")}
      </p>
      {managed.length === 0 ? (
        <p className="text-text-light text-[0.85rem]">{t("seasonDialog.noSeason")}</p>
      ) : (
        managed.map((season) => (
          <SeasonScheduleAdmin
            // Keyed on the stored dates too, so the fields pick up a change
            // (e.g. Close voting now) once seasons refetch.
            key={`${season.id}-${season.planned_end_at}-${season.voting_closes_at}`}
            season={season}
            nextSeason={nextSeasonOf(season, seasons)}
            now={now}
            onSave={async (schedule) => {
              await updateSeasonVotingSchedule(season.id, schedule);
              onChanged();
            }}
            onOpenVoting={async () => {
              await openAwardVoting(season.id);
              onChanged();
            }}
            onCloseVoting={async () => {
              await closeAwardVoting(season.id);
              onChanged();
            }}
            onCount={async () => {
              await finalizeSeasonAwards(season.id);
              onChanged();
            }}
          />
        ))
      )}
    </AdminCard>
  );
}
