import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Avatar } from "./Avatar";
import { prepareAvatar } from "../lib/avatars";
import { removeAvatarFile, uploadAvatar } from "../lib/supabase";
import { linkErrorKey } from "../lib/playerLinking";

const PREP_ERRORS = ["not_an_image", "too_large", "unreadable"];

interface AvatarEditorProps {
  name: string;
  path: string | null | undefined;
  color?: string;
  seed?: string;
  /** Diameter in rem. */
  size?: number;
  canEdit: boolean;
  /** Stores the new object name (null removes); throws on refusal. */
  save: (path: string | null) => Promise<void>;
  /** Called after a successful change, e.g. to refetch the dashboard. */
  onSaved?: () => void;
}

/**
 * The big picture in the player and team dialogs (#148). With `canEdit`,
 * clicking it picks a file; it's cropped and scaled in the browser, uploaded
 * under a fresh name, stored, and only then is the old file removed - so a
 * refusal at any step leaves the old picture in place.
 */
export function AvatarEditor({
  name,
  path,
  color,
  seed,
  size = 4,
  canEdit,
  save,
  onSaved,
}: AvatarEditorProps) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  // A change shows at once, before the refetch brings it back as `path`. It's
  // tied to the `path` it replaced, so a newer prop (another tab's change)
  // wins again.
  const [local, setLocal] = useState<{ over: string | null; value: string | null } | null>(null);
  const current =
    local && local.over === (path ?? null) ? local.value : (path ?? null);
  const setCurrent = (value: string | null) =>
    setLocal({ over: path ?? null, value });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const errorText = (e: unknown) => {
    const message = e instanceof Error ? e.message : "";
    if (PREP_ERRORS.includes(message)) return t(`avatar.errors.${message}`);
    const key = linkErrorKey(e);
    return key ? t(key) : t("avatar.errors.uploadFailed");
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    let uploaded: string | null = null;
    try {
      const blob = await prepareAvatar(file);
      uploaded = await uploadAvatar(blob);
      await save(uploaded);
      const old = current;
      setCurrent(uploaded);
      uploaded = null;
      if (old) void removeAvatarFile(old);
      onSaved?.();
    } catch (e) {
      if (uploaded) void removeAvatarFile(uploaded);
      setError(errorText(e));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const handleRemove = async () => {
    if (!current) return;
    setBusy(true);
    setError(null);
    try {
      await save(null);
      const old = current;
      setCurrent(null);
      void removeAvatarFile(old);
      onSaved?.();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (!canEdit) {
    return <Avatar name={name} path={current} size={size} color={color} seed={seed} />;
  }

  return (
    <div className="avatar-editor">
      <button
        type="button"
        className="avatar-editor-button"
        onClick={() => inputRef.current?.click()}
        disabled={busy}
        title={current ? t("avatar.change") : t("avatar.upload")}
        aria-label={current ? t("avatar.change") : t("avatar.upload")}
      >
        <Avatar name={name} path={current} size={size} color={color} seed={seed} />
        <span className="avatar-editor-overlay" aria-hidden="true">
          {busy ? "…" : "📷"}
        </span>
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        hidden
        data-testid="avatar-input"
        onChange={(e) => handleFile(e.target.files?.[0])}
      />
      {current && (
        <button
          type="button"
          className="avatar-editor-remove"
          onClick={handleRemove}
          disabled={busy}
        >
          {t("avatar.remove")}
        </button>
      )}
      {error && (
        <p className="avatar-editor-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
