import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../../lib/api/client";
import { UseSkillForm } from "./UseSkillForm";

afterEach(() => vi.restoreAllMocks());

describe("UseSkillForm", () => {
  it("disables Plan/Apply and skips skillUse when workspace is blank", async () => {
    const useSkill = vi.spyOn(api, "skillUse").mockResolvedValue({
      ok: true,
      cmd: "skill.use",
      request_id: "req-use",
      data: { steps: [] },
    });

    render(<UseSkillForm skillName="demo" targets={[]} readOnly={false} onMutation={() => {}} />);

    expect(screen.getByRole("button", { name: "Plan" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Plan" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(useSkill).not.toHaveBeenCalled();
  });

  it("forwards explicit managed-target adoption intent when workspace is set", async () => {
    const useSkill = vi.spyOn(api, "skillUse").mockResolvedValue({
      ok: true,
      cmd: "skill.use",
      request_id: "req-use",
      data: { steps: [] },
    });

    render(<UseSkillForm skillName="demo" targets={[]} readOnly={false} onMutation={() => {}} />);
    fireEvent.change(screen.getByPlaceholderText("workspace path"), {
      target: { value: "/repo/demo" },
    });
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /Adopt the existing agent skills directory as a managed Loom target/,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Plan" }));

    await waitFor(() => {
      expect(useSkill).toHaveBeenCalledWith(
        "demo",
        expect.objectContaining({
          adopt: true,
          apply: false,
          workspace: "/repo/demo",
          scope: "project",
        }),
      );
    });
  });

  it("shows adoption blockers only for the previewed inputs and requires explicit consent", async () => {
    const use = vi.spyOn(api, "skillUse").mockResolvedValue({
      ok: true, cmd: "skill.use", request_id: "preview",
      data: { steps: [
        { agent: "claude", target_path: "/first/claude", requires_adopt: false },
        { agent: "codex", target_path: "/first/codex", requires_adopt: true },
      ] },
    });
    render(<UseSkillForm skillName="demo" targets={[]} readOnly={false} onMutation={() => {}} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /^codex$/i }));
    const workspace = screen.getByPlaceholderText("workspace path");
    fireEvent.change(workspace, { target: { value: "/first" } });
    fireEvent.click(screen.getByRole("button", { name: "Plan" }));
    const warning = await screen.findByText(/Adoption required for codex: \/first\/codex/);
    expect(warning).not.toHaveTextContent("/first/claude");
    const apply = screen.getByRole("button", { name: "Apply" });
    expect(apply).toBeDisabled();
    fireEvent.click(apply);
    expect(use).toHaveBeenCalledTimes(1);
    const consent = screen.getByRole("checkbox", { name: /Adopt the existing/ });
    fireEvent.click(consent);
    expect(apply).toBeEnabled();
    fireEvent.click(consent);
    expect(apply).toBeDisabled();
    fireEvent.change(workspace, { target: { value: "/second" } });
    expect(screen.queryByText(/Adoption required/)).not.toBeInTheDocument();
    expect(screen.queryByText(/agents planned/)).not.toBeInTheDocument();
    expect(apply).toBeEnabled();
  });
});
