import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Avatar } from "./Avatar";

describe("Avatar", () => {
  it("shows the picture when there is one", () => {
    render(<Avatar name="Anna Müller" path="abc.webp" />);
    const img = screen.getByRole("img", { name: "Anna Müller" });
    expect(img.tagName).toBe("IMG");
    expect(img).toHaveAttribute(
      "src",
      expect.stringMatching(/\/storage\/v1\/object\/public\/avatars\/abc\.webp$/),
    );
  });

  it("shows initials without a picture", () => {
    render(<Avatar name="Anna Müller" path={null} />);
    const fallback = screen.getByRole("img", { name: "Anna Müller" });
    expect(fallback.tagName).toBe("SPAN");
    expect(fallback).toHaveTextContent("AM");
  });

  it("falls back to initials when the picture fails to load", () => {
    render(<Avatar name="Ben" path="gone.webp" />);
    fireEvent.error(screen.getByRole("img", { name: "Ben" }));
    expect(screen.getByRole("img", { name: "Ben" })).toHaveTextContent("BE");
  });

  it("uses the given colour for the fallback", () => {
    render(<Avatar name="Ben" color="#ff0000" />);
    expect(screen.getByRole("img", { name: "Ben" })).toHaveStyle({
      backgroundColor: "#ff0000",
    });
  });
});
