import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AvatarEditor } from "./AvatarEditor";

const { uploadAvatar, removeAvatarFile, prepareAvatar } = vi.hoisted(() => ({
  uploadAvatar: vi.fn(),
  removeAvatarFile: vi.fn(),
  prepareAvatar: vi.fn(),
}));
vi.mock("../lib/supabase", () => ({
  uploadAvatar,
  removeAvatarFile,
}));
vi.mock("../lib/avatars", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/avatars")>()),
  prepareAvatar,
}));

const photo = () => new File(["x"], "me.jpg", { type: "image/jpeg" });

beforeEach(() => {
  uploadAvatar.mockReset().mockResolvedValue("new.webp");
  removeAvatarFile.mockReset().mockResolvedValue(undefined);
  prepareAvatar.mockReset().mockResolvedValue(new Blob(["y"], { type: "image/webp" }));
});

describe("AvatarEditor", () => {
  it("is just the picture without edit rights", () => {
    render(<AvatarEditor name="Anna" path="old.webp" canEdit={false} save={vi.fn()} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByTestId("avatar-input")).toBeNull();
  });

  it("uploads, stores, then removes the old file", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const onSaved = vi.fn();
    render(
      <AvatarEditor name="Anna" path="old.webp" canEdit save={save} onSaved={onSaved} />,
    );
    await userEvent.upload(screen.getByTestId("avatar-input"), photo());

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(save).toHaveBeenCalledWith("new.webp");
    expect(removeAvatarFile).toHaveBeenCalledWith("old.webp");
    expect(removeAvatarFile).not.toHaveBeenCalledWith("new.webp");
    expect(screen.getByRole("img", { name: "Anna" })).toHaveAttribute(
      "src",
      expect.stringMatching(/avatars\/new\.webp$/),
    );
  });

  it("keeps the old picture and cleans up the upload when saving is refused", async () => {
    const save = vi.fn().mockRejectedValue({ message: "player_already_linked" });
    render(<AvatarEditor name="Anna" path="old.webp" canEdit save={save} />);
    await userEvent.upload(screen.getByTestId("avatar-input"), photo());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Someone has already claimed this player.",
    );
    expect(removeAvatarFile).toHaveBeenCalledWith("new.webp");
    expect(removeAvatarFile).not.toHaveBeenCalledWith("old.webp");
    expect(screen.getByRole("img", { name: "Anna" })).toHaveAttribute(
      "src",
      expect.stringMatching(/avatars\/old\.webp$/),
    );
  });

  it("explains a file it can't use, without uploading", async () => {
    prepareAvatar.mockRejectedValue(new Error("too_large"));
    render(<AvatarEditor name="Anna" path={null} canEdit save={vi.fn()} />);
    await userEvent.upload(screen.getByTestId("avatar-input"), photo());

    expect(await screen.findByRole("alert")).toHaveTextContent(/too large/);
    expect(uploadAvatar).not.toHaveBeenCalled();
  });

  it("removes the picture", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    render(<AvatarEditor name="Anna Berg" path="old.webp" canEdit save={save} />);
    await userEvent.click(screen.getByRole("button", { name: "Remove picture" }));

    await waitFor(() => expect(save).toHaveBeenCalledWith(null));
    expect(removeAvatarFile).toHaveBeenCalledWith("old.webp");
    expect(await screen.findByRole("img", { name: "Anna Berg" })).toHaveTextContent("AB");
    expect(screen.queryByRole("button", { name: "Remove picture" })).toBeNull();
  });
});
