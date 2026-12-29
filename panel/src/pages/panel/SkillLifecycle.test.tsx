import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../lib/api/client";
import { LifecycleActions } from "./SkillLifecycle";

afterEach(() => {
  vi.restoreAllMocks();
});

it("replaces a previous lifecycle error when the next action starts and succeeds", async () => {
  vi.spyOn(api, "skillCommit").mockRejectedValue(new Error("fixture conflict"));
  let finish!: () => void;
  const anchor = vi.spyOn(api, "skillReleaseAnchor").mockImplementation(
    () => new Promise((resolve) => {
      finish = () => resolve({ ok: true, cmd: "skill.release", request_id: "req-anchor" });
    }),
  );
  const onMutation = vi.fn();
  render(<LifecycleActions skillName="fixture" readOnly={false} onMutation={onMutation} />);

  fireEvent.click(screen.getByRole("button", { name: "Commit" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("skill commit: fixture conflict");

  fireEvent.click(screen.getByRole("button", { name: "Anchor" }));
  expect(anchor).toHaveBeenCalledWith("fixture");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("button", { name: "anchoring..." })).toBeDisabled();
  await act(async () => { finish(); });

  expect(await screen.findByRole("status")).toHaveTextContent("skill release --anchor");
  expect(onMutation).toHaveBeenCalledTimes(1);
});
