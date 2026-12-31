import { useState, type ReactNode } from "react";

interface AdminCardProps {
  /** Names the card in storage, so each one is remembered on its own. */
  id: string;
  title: string;
  children: ReactNode;
}

/**
 * A card of the Admin tab, collapsible by its heading. What you collapsed stays
 * that way on this device. The content stays mounted while collapsed, so a
 * half-filled form survives it. SectionNav opens a collapsed card it jumps to.
 */
export function AdminCard({ id, title, children }: AdminCardProps) {
  const storageKey = `admin-card-${id}`;
  const [open, setOpen] = useState(() => localStorage.getItem(storageKey) !== "closed");

  const handleToggle = (isOpen: boolean) => {
    setOpen(isOpen);
    if (isOpen) localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, "closed");
  };

  return (
    <details
      className="card admin-card"
      open={open}
      onToggle={(e) => handleToggle(e.currentTarget.open)}
    >
      <summary className="admin-card-summary">
        <h2>{title}</h2>
      </summary>
      {children}
    </details>
  );
}
