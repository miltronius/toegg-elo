import { beforeEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AdminCard } from "./AdminCard";

beforeEach(() => localStorage.clear());

const show = (id = "players") =>
  render(
    <AdminCard id={id} title="Players">
      <p>content</p>
    </AdminCard>,
  );
const card = () => screen.getByRole("heading", { name: "Players" }).closest("details")!;

describe("AdminCard", () => {
  it("starts open, and collapses on a click on its heading", async () => {
    show();
    expect(card().open).toBe(true);
    await userEvent.click(screen.getByRole("heading", { name: "Players" }));
    expect(card().open).toBe(false);
  });

  it("is still collapsed the next time, on its own", async () => {
    const { unmount } = show();
    await userEvent.click(screen.getByRole("heading", { name: "Players" }));
    await new Promise((r) => setTimeout(r, 0)); // toggle fires as a task
    unmount();
    const again = show();
    expect(card().open).toBe(false);
    again.unmount();
    show("banners");
    expect(card().open).toBe(true);
  });

  it("remembers being opened again", async () => {
    localStorage.setItem("admin-card-players", "closed");
    const { unmount } = show();
    expect(card().open).toBe(false);
    await userEvent.click(screen.getByRole("heading", { name: "Players" }));
    await new Promise((r) => setTimeout(r, 0));
    unmount();
    show();
    expect(card().open).toBe(true);
  });
});
