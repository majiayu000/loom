import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, type SkillDiffPayload } from "../../lib/api/client";
import { SkillDiff } from "./SkillLifecycle";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function diff(rev: string): SkillDiffPayload {
  return {
    ok: true,
    data: { skill: "demo", rev_a: rev, rev_b: "head", files: [] },
  };
}

describe("skill revision diff", () => {
  it("does not show the previous comparison when the new response has no data", async () => {
    vi.spyOn(api, "skillDiff")
      .mockResolvedValueOnce(diff("old"))
      .mockResolvedValueOnce({ ok: true });
    render(<SkillDiff skillName="demo" />);
    expect(await screen.findByText("old -> head")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("rev_a"), { target: { value: "new" } });
    expect(await screen.findByText("Diff response is missing revision or file data.")).toBeInTheDocument();
    expect(screen.queryByText("old -> head")).not.toBeInTheDocument();
    expect(screen.queryByText(/No changes/)).not.toBeInTheDocument();
  });

  it.each(["success", "error"])("ignores a late %s from a superseded comparison", async (outcome) => {
    let resolve!: (value: SkillDiffPayload) => void;
    let reject!: (reason: Error) => void;
    const pending = new Promise<SkillDiffPayload>((yes, no) => { resolve = yes; reject = no; });
    vi.spyOn(api, "skillDiff")
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce(diff("new"));
    render(<SkillDiff skillName="demo" />);
    fireEvent.change(screen.getByPlaceholderText("rev_a"), { target: { value: "new" } });
    expect(await screen.findByText("new -> head")).toBeInTheDocument();
    await act(async () => {
      if (outcome === "success") resolve(diff("old"));
      else reject(new Error("late read failure"));
      await pending.catch(() => {});
    });
    expect(screen.getByText("new -> head")).toBeInTheDocument();
    expect(screen.queryByText("old -> head")).not.toBeInTheDocument();
    expect(screen.queryByText("late read failure")).not.toBeInTheDocument();
  });
});
