import { useState } from "react";
import { useTranslation } from "react-i18next";
import { createPlayer, Player, restorePlayer } from "../lib/supabase";
import { useMe } from "../contexts/AuthContext";
import { generateAnonymousName } from "../lib/anonymousNames";
import { DATE_LOCALE } from "../lib/i18n";
import { linkErrorKey } from "../lib/playerLinking";

interface CreatePlayerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onPlayerCreated: () => void;
  players: Player[];
}

/** Postgres' unique_violation: someone else added the name since our list loaded. */
const isNameTaken = (err: unknown) =>
  typeof err === "object" && err !== null && "code" in err && err.code === "23505";

/**
 * Adds a player. Names are unique, and a deleted player keeps theirs, so a name
 * that belongs to one is explained - with a Restore button for admins - rather
 * than failing with the database's own message.
 */
export function CreatePlayerModal({
  isOpen,
  onClose,
  onPlayerCreated,
  players,
}: CreatePlayerModalProps) {
  const { t } = useTranslation();
  const { role } = useMe();
  const [name, setName] = useState("");
  const [anonymousName, setAnonymousName] = useState("");
  // True once the user manually edits the anonymous name, so we stop auto-prefilling it.
  const [anonEdited, setAnonEdited] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The deleted player who has the typed name, when that's what's in the way.
  const [deletedNamesake, setDeletedNamesake] = useState<Player | null>(null);

  const takenNames = players
    .map((p) => p.anonymous_name)
    .filter((n): n is string => !!n);

  const clearError = () => {
    setError(null);
    setDeletedNamesake(null);
  };

  const handleNameChange = (value: string) => {
    setName(value);
    clearError();
    if (!anonEdited) {
      setAnonymousName(value.trim() ? generateAnonymousName(value, takenNames) : "");
    }
  };

  const handleRegenerate = () => {
    setAnonymousName(generateAnonymousName(name, takenNames));
    setAnonEdited(false);
  };

  const reset = () => {
    setName("");
    setAnonymousName("");
    setAnonEdited(false);
  };

  const run = async (action: () => Promise<unknown>, errorText: (err: unknown) => string) => {
    setLoading(true);
    clearError();
    try {
      await action();
      reset();
      onPlayerCreated();
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const newName = name.trim();
    if (!newName) return;

    const namesake = players.find((p) => p.name === newName);
    if (namesake?.deleted_at) {
      const date = new Date(namesake.deleted_at).toLocaleDateString(DATE_LOCALE, {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      });
      const key = role === "admin" ? "nameDeletedAdmin" : "nameDeleted";
      setError(t(`playerModal.${key}`, { name: newName, date }));
      setDeletedNamesake(namesake);
      return;
    }
    const taken = t("playerModal.nameTaken", { name: newName });
    if (namesake) {
      setError(taken);
      return;
    }

    const finalAnon = anonymousName.trim() || generateAnonymousName(newName, takenNames);
    void run(
      () => createPlayer(newName, finalAnon),
      (err) => (isNameTaken(err) ? taken : t("playerModal.createError")),
    );
  };

  const handleRestore = (player: Player) =>
    void run(
      () => restorePlayer(player.id),
      (err) => t(linkErrorKey(err) ?? "playerModal.restoreError"),
    );

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[1000]" onClick={onClose}>
      <div className="modal-panel bg-white rounded-lg p-8 max-w-[400px] w-[90%] shadow-[0_20px_25px_-5px_rgba(0,0,0,0.1)]" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-2xl font-semibold mb-6 text-text">{t("playerModal.createTitle")}</h2>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <input
            type="text"
            placeholder={t("playerModal.playerName")}
            value={name}
            onChange={(e) => handleNameChange(e.target.value)}
            required
            disabled={loading}
            className="w-full px-3 py-2.5 border border-border rounded-md text-[0.95rem] focus:outline-none focus:border-primary focus:ring-[3px] focus:ring-primary/10 disabled:bg-bg-light disabled:cursor-not-allowed disabled:opacity-60"
          />
          <div className="flex flex-col gap-1">
            <label className="text-xs text-text-light">
              {t("playerModal.anonymousLabel")}
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder={t("playerModal.anonymousName")}
                value={anonymousName}
                onChange={(e) => {
                  setAnonymousName(e.target.value);
                  setAnonEdited(true);
                }}
                disabled={loading}
                className="flex-1 px-3 py-2.5 border border-border rounded-md text-[0.95rem] focus:outline-none focus:border-primary focus:ring-[3px] focus:ring-primary/10 disabled:bg-bg-light disabled:cursor-not-allowed disabled:opacity-60"
              />
              <button
                type="button"
                onClick={handleRegenerate}
                disabled={loading || !name.trim()}
                title={t("playerModal.regenerate")}
                className="btn-secondary px-3"
              >
                🔁
              </button>
            </div>
          </div>
          {error && (
            <div
              role="alert"
              className="bg-error-light text-error px-4 py-3 rounded-md text-sm border-l-4 border-error"
            >
              {error}
              {deletedNamesake && role === "admin" && (
                <div className="mt-2">
                  <button
                    type="button"
                    className="btn-small"
                    onClick={() => handleRestore(deletedNamesake)}
                  >
                    {t("playerModal.restore", { name: deletedNamesake.name })}
                  </button>
                </div>
              )}
            </div>
          )}
          <div className="flex gap-4 justify-end mt-2">
            <button type="button" className="btn-secondary" onClick={onClose} disabled={loading}>
              {t("playerModal.cancel")}
            </button>
            <button type="submit" className="btn-primary" disabled={loading}>
              {loading ? t("playerModal.creating") : t("playerModal.create")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
