import { afterEach, describe, expect, it, vi } from "vitest";
import { loadSkillMPreferences, saveSkillMPreferences } from "./skillm_prefs";

const STORAGE_KEY = "loom.skillm.preferences";

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("SkillM preferences", () => {
  it("round-trips local appearance preferences", () => {
    saveSkillMPreferences({ dark: false, density: "compact", accent: ["#111111", "#222222", "#333333"] });

    expect(loadSkillMPreferences()).toEqual({
      dark: false,
      density: "compact",
      accent: ["#111111", "#222222", "#333333"],
    });
  });

  it("falls back to defaults when stored preferences are corrupt", () => {
    window.localStorage.setItem(STORAGE_KEY, "{not-json");

    expect(loadSkillMPreferences()).toEqual({
      dark: true,
      density: "regular",
      accent: ["#ff0080", "#7928ca", "#00d9ff"],
    });
  });

  it.each([
    ["#12345", "#222222", "#333333"],
    ["#111111", "neon", "#333333"],
    ["#111111", "#222222", "   "],
    ["var(--missing)", "#222222", "#333333"],
    ["#111111", "#gggggg", "#333333"],
    ["#111111", "#222222", "#333333 extra"],
  ])("falls back for malformed persisted palette tokens (%s, %s, %s)", (...accent) => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ dark: false, density: "compact", accent }));
    expect(loadSkillMPreferences()).toEqual({
      dark: false,
      density: "compact",
      accent: ["#ff0080", "#7928ca", "#00d9ff"],
    });
  });

  it.each([
    ["#ff0080", "#7928ca", "#00d9ff"],
    ["#34d399", "#0ea5e9", "#a3e635"],
    ["#ff6b35", "#f43f5e", "#fbbf24"],
    ["#AbC", "#abcd", "#A1B2C3D4"],
  ])("round-trips well-formed hex palettes (%s, %s, %s)", (...accent) => {
    const preferences = { dark: false, density: "compact" as const, accent };
    saveSkillMPreferences(preferences);
    expect(loadSkillMPreferences()).toEqual(preferences);
  });

  it("does not throw when localStorage rejects writes", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });

    expect(() => saveSkillMPreferences({ dark: false, density: "compact", accent: ["#111111", "#222222", "#333333"] })).not.toThrow();
  });
});
