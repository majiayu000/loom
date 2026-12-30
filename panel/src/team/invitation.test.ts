import { describe, expect, it } from "vitest";
import { invitationShareValue, invitationToken } from "./TeamSettings";

const token = "a1".repeat(32);

describe("team invitation sharing", () => {
  for (const page of ["tauri://localhost/team.html", "http://tauri.localhost/team.html", "https://tauri.localhost/team.html"]) {
    it("copies a portable token from " + page, () => {
      const value = invitationShareValue(token, page, true);
      expect(value).toBe(token);
      expect(invitationToken(value)).toBe(token);
    });
  }

  it("accepts a desktop link copied by an earlier release", () => {
    expect(invitationToken("  tauri://localhost/team.html?invite=" + token + "  ")).toBe(token);
  });

  it("requires a token in an old desktop link", () => {
    expect(() => invitationToken("tauri://localhost/team.html")).toThrow("邀请链接缺少令牌");
  });

  it("keeps hosted links in their deployment directory", () => {
    const value = invitationShareValue(token, "https://teams.example.test/app/team.html?mode=old#view", false);
    expect(value).toBe("https://teams.example.test/app/team.html?invite=" + token);
    expect(invitationToken(value)).toBe(token);
  });

  it("continues to accept a pasted raw token", () => {
    expect(invitationToken(" " + token + " ")).toBe(token);
  });
});
