import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { ZERO_OPERATION_COUNTS } from "../../types";
import type { Op } from "../../lib/types";
import { OpsPage } from "./OpsPage";

function row(id: string, status: Op["status"], actionable: boolean): Op {
  return { id, status, actionable, kind: "project", skill: id, target: "fixture", method: "copy", time: "now" };
}

it("lists only queue members under replayable while keeping failed membership independent", () => {
  render(<OpsPage ops={[row("queued", "err", true), row("audit", "pending", false)]}
    operationCounts={{ ...ZERO_OPERATION_COUNTS, actionable_operations: 1 }} readOnly={false} onMutation={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: /^replayable\s+1$/i }));
  expect(screen.getByRole("button", { name: "Open activity queued" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Open activity audit" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^failed\s+1$/i }));
  expect(screen.getByRole("button", { name: "Open activity queued" })).toBeInTheDocument();
});

it("does not promote an audit failure to the queue when counts are unavailable", () => {
  render(<OpsPage ops={[row("audit", "err", false)]} operationCounts={null} readOnly={false} onMutation={() => {}} />);
  expect(screen.getByRole("button", { name: "Retry replayable (0)" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Clear replayable" })).toBeDisabled();
  expect(screen.getByText("queue empty")).toBeInTheDocument();
});
