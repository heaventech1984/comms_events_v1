import { describe, expect, it } from "vitest";
import { categoryArt, categoryAccentStyle } from "@/lib/category-art";
import { DEFAULT_COLOURS, parseCategory } from "@/lib/constants";

describe("categoryArt", () => {
  it("maps known types to local SVG art", () => {
    expect(categoryArt("Faith").src).toContain("/categories/christian.svg");
    expect(categoryArt("Social").src).toContain("/categories/meetup.svg");
    expect(categoryArt("Heaven").src).toContain("/categories/heaven.svg");
    expect(parseCategory("Heaven")).toBe("Heaven");
    expect(DEFAULT_COLOURS.Heaven).toBe("#e6b800");
  });

  it("falls back safely for unknown types", () => {
    expect(categoryArt("Other").src).toContain("/categories/");
  });
});

describe("categoryAccentStyle", () => {
  it("sets soft wash variables from a hex colour", () => {
    const style = categoryAccentStyle("#34c759");
    expect(style["--cat" as keyof typeof style]).toBe("#34c759");
    expect(String(style["--cat-soft" as keyof typeof style])).toContain("color-mix");
  });
});
