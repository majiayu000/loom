import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { api } from "./client";
import { convergenceWithLegacyFallback, dedupePanelOps, shouldPollPanelData, usePanelData } from "./usePanelData";
import { ZERO_OPERATION_COUNTS } from "../../types";
import type { Op } from "../types";

function op(overrides: Partial<Op>): Op {
  return {
    id: "op-1",
    status: "pending",
    kind: "sync.push",
    skill: "",
    target: "registry",
    method: "copy",
    time: "now",
    ...overrides,
  };
}

describe("panel polling", () => {
  it("lets a slow request finish across automatic polls and still supersedes it on manual refresh", async () => {
    vi.useFakeTimers();
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const health = vi.spyOn(api, "health").mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({}), 12_000)),
    );
    vi.spyOn(api, "infoWithWarnings").mockResolvedValue({ data: {}, warnings: [] });
    vi.spyOn(api, "workspaceStatusWithWarnings").mockResolvedValue({
      data: { registry: { available: false } }, warnings: [],
    });
    const { result, unmount } = renderHook(() => usePanelData());
    try {
      await act(async () => { await vi.advanceTimersByTimeAsync(12_000); });
      expect(health).toHaveBeenCalledTimes(1);
      expect(result.current.mode).toBe("first-run");
      await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
      expect(health).toHaveBeenCalledTimes(2);
      const previous = health.mock.calls[1][0];
      act(() => result.current.refetch());
      expect(previous?.aborted).toBe(true);
      expect(health).toHaveBeenCalledTimes(3);
    } finally {
      unmount();
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });

  it("pauses interval refreshes while the document is hidden", () => {
    expect(shouldPollPanelData("hidden")).toBe(false);
    expect(shouldPollPanelData("visible")).toBe(true);
  });
});

describe("dedupePanelOps", () => {
  it("keeps operation backlog rows first and removes matching activity rows", () => {
    const pending = op({ id: "request-1", status: "pending" });
    const activity = op({ id: "request-1", status: "ok" });
    const other = op({ id: "request-2", kind: "skill.commit" });

    expect(dedupePanelOps([pending], [activity, other])).toEqual([pending, other]);
  });

  it("dedupes id-less rows by their visible operation identity", () => {
    const first = op({ id: "", kind: "skill.commit", skill: "docs", target: "codex", time: "10:00" });
    const duplicate = op({ id: "", kind: "skill.commit", skill: "docs", target: "codex", time: "10:00" });
    const changed = op({ id: "", kind: "skill.commit", skill: "docs", target: "claude", time: "10:00" });

    expect(dedupePanelOps([first], [duplicate, changed])).toEqual([first, changed]);
  });
});

describe("convergenceWithLegacyFallback", () => {
  it("uses legacy sync only for registry transport and fails closed for other axes", () => {
    const convergence = convergenceWithLegacyFallback(undefined, {
      sync_state: "SYNCED",
      operation_counts: ZERO_OPERATION_COUNTS,
    });

    expect(convergence.registry_transport.state).toBe("SYNCED");
    expect(convergence.projections.state).toBe("unknown");
    expect(convergence.visibility.state).toBe("unknown");
    expect(convergence.complete).toBe(false);
    expect(convergence.incomplete_axes).toEqual(["projections", "visibility"]);
  });
});
