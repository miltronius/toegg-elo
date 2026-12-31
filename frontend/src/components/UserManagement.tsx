import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  adminLinkPlayer,
  getAllPlayerAccounts,
  getAllProfiles,
  recomputeAllAchievementsAdmin,
  unlinkPlayer,
  updateUserRole,
  type Player,
  type PlayerAccount,
  type Profile,
  type Role,
} from "../lib/supabase";
import { activePlayers } from "../lib/deletedPlayers";
import { linkErrorKey } from "../lib/playerLinking";
import { comparePlayerNames } from "../lib/playerSearch";
import { matchesSearch, type TableSort } from "../lib/tableSort";
import { AdminCard } from "./AdminCard";
import { FilterToggle, SortableTh, TableSearch } from "./AdminTable";
import { PlayerAutocomplete } from "./PlayerAutocomplete";
import { useAuth } from "../contexts/AuthContext";
import { DATE_LOCALE } from "../lib/i18n";

// In ascending order of rights, which is also how the Role column sorts.
const ROLES: Role[] = ["viewer", "user", "admin"];
type SortKey = "email" | "role" | "player" | "joined";

export function UserManagement({
  players,
  onRecomputed,
  onLinksChanged,
}: {
  players: Player[];
  onRecomputed?: () => void;
  onLinksChanged?: () => void;
}) {
  const { t } = useTranslation();
  const { user, refreshMyPlayer } = useAuth();
  const [allLinks, setLinks] = useState<PlayerAccount[]>([]);
  // Profile currently choosing a player (Link or Change), or null.
  const [picking, setPicking] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<Role | "all">("all");
  const [sort, setSort] = useState<TableSort<SortKey>>({ key: "joined", dir: "asc" });
  const [recomputing, setRecomputing] = useState(false);
  const [recomputeMsg, setRecomputeMsg] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([getAllProfiles(), getAllPlayerAccounts()])
      .then(([p, l]) => {
        setProfiles(p);
        setLinks(l);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  const handleRoleChange = async (profileId: string, newRole: Role) => {
    setSaving(profileId);
    try {
      await updateUserRole(profileId, newRole);
      setProfiles((prev) =>
        prev.map((p) => (p.id === profileId ? { ...p, role: newRole } : p))
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : t("userManagement.updateRoleError"));
    } finally {
      setSaving(null);
    }
  };

  const playerById = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  // Read once, so a player removed for good since then still has theirs in it.
  const links = allLinks.filter((l) => playerById.has(l.player_id));
  const linkedPlayerIds = links.map((l) => l.player_id);

  const rows = useMemo(() => {
    const playerOf = new Map(allLinks.map((l) => [l.user_id, playerById.get(l.player_id)]));
    const byEmail = (a: Profile, b: Profile) => a.email.localeCompare(b.email, DATE_LOCALE);
    const compare: Record<SortKey, (a: Profile, b: Profile) => number> = {
      email: byEmail,
      role: (a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role),
      player: (a, b) => {
        const [pa, pb] = [playerOf.get(a.id), playerOf.get(b.id)];
        return pa && pb ? comparePlayerNames(pa, pb) : 0;
      },
      joined: (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
    };
    const sign = sort.dir === "asc" ? 1 : -1;
    // Sorted by player, the accounts without one come last either way.
    const last = (p: Profile) => Number(sort.key === "player" && !playerOf.get(p.id));
    return profiles
      .filter((p) => roleFilter === "all" || p.role === roleFilter)
      .filter((p) => matchesSearch(search, [p.email, playerOf.get(p.id)?.name]))
      .sort((a, b) => last(a) - last(b) || sign * compare[sort.key](a, b) || byEmail(a, b));
  }, [profiles, allLinks, playerById, search, roleFilter, sort]);

  const afterLinkChange = async (profileId: string) => {
    try {
      setLinks(await getAllPlayerAccounts());
    } catch (e) {
      setLinkError(e instanceof Error ? e.message : t("userManagement.linkError"));
    }
    if (profileId === user?.id) await refreshMyPlayer();
    onLinksChanged?.();
  };

  const reportLinkError = (e: unknown) =>
    setLinkError(t(linkErrorKey(e) ?? "userManagement.linkError"));

  const handleLink = async (profile: Profile, playerId: string) => {
    if (!playerId) return;
    setSaving(profile.id);
    setLinkError(null);
    const current = links.find((l) => l.user_id === profile.id);
    try {
      // Change = unlink + link, as the spec defines a reassign. If the link
      // half fails the account is left unlinked, and the error says why.
      if (current) await unlinkPlayer(current.player_id);
      await adminLinkPlayer(profile.id, playerId);
    } catch (e) {
      reportLinkError(e);
    } finally {
      setPicking(null);
      setSaving(null);
      await afterLinkChange(profile.id);
    }
  };

  const handleUnlink = async (profile: Profile, link: PlayerAccount) => {
    const name = playerById.get(link.player_id)?.name ?? "?";
    if (
      !confirm(
        t("userManagement.confirmUnlink", { player: name, email: profile.email }),
      )
    )
      return;
    setSaving(profile.id);
    setLinkError(null);
    try {
      await unlinkPlayer(link.player_id);
    } catch (e) {
      reportLinkError(e);
    } finally {
      setSaving(null);
      await afterLinkChange(profile.id);
    }
  };

  // Who on the left, buttons flush right, so they line up whatever the names.
  const playerCell = (who: ReactNode, buttons: ReactNode) => (
    <div className="flex items-center justify-between gap-3">
      {who}
      <span className="flex items-center gap-2">{buttons}</span>
    </div>
  );

  const renderPlayerCell = (profile: Profile) => {
    const link = links.find((l) => l.user_id === profile.id);
    const busy = saving === profile.id;
    if (picking === profile.id) {
      return playerCell(
        <PlayerAutocomplete
          compact
          players={activePlayers(players)}
          value=""
          excludeIds={linkedPlayerIds}
          placeholder={t("userManagement.pickPlayer")}
          onChange={(id) => handleLink(profile, id)}
          disabled={busy}
        />,
        <button
          className="btn-small btn-cancel"
          onClick={() => setPicking(null)}
          disabled={busy}
        >
          ✕
        </button>,
      );
    }
    if (link) {
      return playerCell(
        <span>🪪 {playerById.get(link.player_id)?.name ?? "?"}</span>,
        <>
          <button
            className="btn-small"
            onClick={() => setPicking(profile.id)}
            disabled={busy}
          >
            {t("userManagement.change")}
          </button>
          <button
            className="btn-small btn-cancel"
            onClick={() => handleUnlink(profile, link)}
            disabled={busy}
          >
            {t("userManagement.unlink")}
          </button>
        </>,
      );
    }
    if (profile.role === "viewer") {
      return (
        <span className="text-text-light text-[0.8rem]">
          {t("userManagement.linkViewerHint")}
        </span>
      );
    }
    return playerCell(
      <span aria-hidden="true" className="text-text-light">
        –
      </span>,
      <button
        className="btn-small"
        onClick={() => setPicking(profile.id)}
        disabled={busy}
      >
        {t("userManagement.link")}
      </button>,
    );
  };

  const handleRecompute = async () => {
    setRecomputing(true);
    setRecomputeMsg(null);
    try {
      const { players, matches } = await recomputeAllAchievementsAdmin();
      setRecomputeMsg(
        t("userManagement.recomputeDone", { players, matches })
      );
      onRecomputed?.();
    } catch (e) {
      setRecomputeMsg(
        e instanceof Error ? e.message : t("userManagement.recomputeError")
      );
    } finally {
      setRecomputing(false);
    }
  };

  const title = t("userManagement.title");
  if (loading || error) {
    return (
      <AdminCard id="users" title={title}>
        {loading ? (
          <div className="text-center p-8 text-text-light">{t("userManagement.loading")}</div>
        ) : (
          <div className="bg-error-light text-error px-4 py-3 rounded-md text-sm border-l-4 border-error">
            {error}
          </div>
        )}
      </AdminCard>
    );
  }
  const th = { sort, onSort: setSort };

  return (
    <AdminCard id="users" title={title}>
      {linkError && (
        <div
          role="alert"
          className="bg-error-light text-error px-4 py-3 rounded-md text-sm border-l-4 border-error"
        >
          {linkError}
        </div>
      )}
      <div className="admin-table-filters">
        <TableSearch value={search} onChange={setSearch} label={t("userManagement.search")} />
        <FilterToggle
          label={t("userManagement.role")}
          options={[
            { value: "all", label: t("userManagement.allRoles") },
            ...ROLES.map((r) => ({ value: r, label: t(`userManagement.roles.${r}`) })),
          ]}
          value={roleFilter}
          onChange={setRoleFilter}
        />
      </div>
      <table className="admin-table">
        <thead>
          <tr>
            <SortableTh sortKey="email" {...th}>
              {t("userManagement.email")}
            </SortableTh>
            <SortableTh sortKey="role" firstDir="desc" {...th}>
              {t("userManagement.role")}
            </SortableTh>
            <SortableTh sortKey="player" {...th}>
              {t("userManagement.player")}
            </SortableTh>
            <SortableTh sortKey="joined" firstDir="desc" {...th}>
              {t("userManagement.joined")}
            </SortableTh>
          </tr>
        </thead>
        <tbody>
          {rows.map((profile) => (
            <tr key={profile.id} className={profile.id === user?.id ? "bg-bg-light" : ""}>
              <td>
                {profile.email}
                {profile.id === user?.id && <span className="text-text-light text-[0.8rem]">{t("userManagement.you")}</span>}
              </td>
              <td>
                <select
                  value={profile.role}
                  onChange={(e) => handleRoleChange(profile.id, e.target.value as Role)}
                  disabled={saving === profile.id || profile.id === user?.id}
                  className="px-2 py-1.5 border border-border rounded-md text-[0.875rem] bg-white cursor-pointer disabled:opacity-60 disabled:cursor-default font-[inherit]"
                >
                  {ROLES.map((r) => (
                    <option key={r} value={r}>{t(`userManagement.roles.${r}`)}</option>
                  ))}
                </select>
                {saving === profile.id && <span className="text-text-light text-[0.8rem] ml-2">{t("userManagement.saving")}</span>}
              </td>
              <td>
                {renderPlayerCell(profile)}
              </td>
              <td className="text-text-light">
                {new Date(profile.created_at).toLocaleDateString(DATE_LOCALE, { day: "2-digit", month: "2-digit", year: "numeric" })}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && (
        <p className="text-text-light text-[0.85rem] mt-4">{t("userManagement.noneMatch")}</p>
      )}

      <div className="mt-6 pt-4 border-t border-border-light">
        <h3 className="font-semibold">{t("userManagement.achievements")}</h3>
        <p className="text-text-light text-[0.85rem] mt-1 mb-3">
          {t("userManagement.rebuildHint")}
        </p>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleRecompute}
            disabled={recomputing}
            className="btn-secondary disabled:opacity-60 disabled:cursor-default"
          >
            {recomputing ? t("userManagement.recomputing") : t("userManagement.recompute")}
          </button>
          {recomputeMsg && (
            <span className="text-text-light text-[0.85rem]">{recomputeMsg}</span>
          )}
        </div>
      </div>
    </AdminCard>
  );
}
