import { useState } from "react";
import { avatarInitials, avatarUrl } from "../lib/avatars";
import { hashHue, hslHex } from "../lib/colors";

interface AvatarProps {
  /** Used for the initials and the alt text. */
  name: string;
  /** Object name in the avatars bucket; null/undefined shows the initials. */
  path?: string | null;
  /** Diameter in rem. */
  size?: number;
  /** Fallback circle colour; defaults to a stable hue from `seed` or the name. */
  color?: string;
  seed?: string;
  className?: string;
}

/**
 * A round profile picture (#148), or the name's initials on a coloured circle
 * when there is none - or when the image fails to load, so a deleted file
 * never leaves a broken-image icon.
 */
export function Avatar({
  name,
  path,
  size = 2,
  color,
  seed,
  className,
}: AvatarProps) {
  // Remembers which path failed, so a new picture gets its own chance.
  const [failedPath, setFailedPath] = useState<string | null>(null);
  const failed = path != null && path === failedPath;

  const style = {
    width: `${size}rem`,
    height: `${size}rem`,
    fontSize: `${size * 0.4}rem`,
  };
  const classes = `avatar${className ? ` ${className}` : ""}`;

  if (path && !failed) {
    return (
      <img
        className={classes}
        style={style}
        src={avatarUrl(path)}
        alt={name}
        loading="lazy"
        decoding="async"
        onError={() => setFailedPath(path)}
      />
    );
  }

  return (
    <span
      className={`${classes} avatar-initials`}
      style={{
        ...style,
        backgroundColor: color ?? hslHex(hashHue(seed ?? name), 0.55, 0.55),
      }}
      role="img"
      aria-label={name}
    >
      {avatarInitials(name)}
    </span>
  );
}
