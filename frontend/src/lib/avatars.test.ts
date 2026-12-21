import { describe, expect, it } from "vitest";
import {
  MAX_SOURCE_BYTES,
  avatarFileName,
  avatarInitials,
  centerSquare,
  checkSourceFile,
} from "./avatars";

describe("avatarInitials", () => {
  it("takes the first letters of the first and last word", () => {
    expect(avatarInitials("Anna Maria Müller")).toBe("AM");
  });

  it("takes two letters of a single word", () => {
    expect(avatarInitials("anna")).toBe("AN");
  });

  it("reads a default team name as two words", () => {
    expect(avatarInitials("Anna & Ben")).toBe("AB");
  });

  it("keeps umlauts and skips leading punctuation", () => {
    expect(avatarInitials("Özil \"Ürs\"")).toBe("ÖÜ");
  });

  it("falls back to ? for an empty name", () => {
    expect(avatarInitials("  ")).toBe("?");
  });
});

describe("centerSquare", () => {
  it("crops the middle of a landscape image", () => {
    expect(centerSquare(400, 300)).toEqual({ sx: 50, sy: 0, size: 300 });
  });

  it("crops the middle of a portrait image", () => {
    expect(centerSquare(300, 401)).toEqual({ sx: 0, sy: 50, size: 300 });
  });

  it("leaves a square alone", () => {
    expect(centerSquare(256, 256)).toEqual({ sx: 0, sy: 0, size: 256 });
  });
});

describe("avatarFileName", () => {
  const uuid = () => "0f8fad5b-d9cb-469f-a165-70867728950e";

  it("names by type, matching avatar_name_valid() in SQL", () => {
    const pattern =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|png|jpg)$/;
    for (const [type, ext] of [
      ["image/webp", "webp"],
      ["image/png", "png"],
      ["image/jpeg", "jpg"],
    ]) {
      const name = avatarFileName(type, uuid);
      expect(name).toBe(`${uuid()}.${ext}`);
      expect(name).toMatch(pattern);
    }
  });

  it("refuses a type the bucket won't take", () => {
    expect(avatarFileName("image/gif", uuid)).toBeNull();
  });

  it("is random by default", () => {
    expect(avatarFileName("image/webp")).not.toBe(avatarFileName("image/webp"));
  });
});

describe("checkSourceFile", () => {
  it("accepts any image within the size limit", () => {
    expect(checkSourceFile({ type: "image/heic", size: 3_000_000 })).toBeNull();
  });

  it("refuses something that isn't an image", () => {
    expect(checkSourceFile({ type: "application/pdf", size: 10 })).toBe(
      "not_an_image",
    );
  });

  it("refuses a huge file before decoding it", () => {
    expect(
      checkSourceFile({ type: "image/jpeg", size: MAX_SOURCE_BYTES + 1 }),
    ).toBe("too_large");
  });
});
