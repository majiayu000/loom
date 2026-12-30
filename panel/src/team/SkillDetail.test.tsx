import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { PublishForm } from "./PublishForm";
import { SkillDetail } from "./SkillDetail";
import { TeamForms, invitationToken } from "./TeamSettings";
import * as client from "./client";
vi.mock("./client", async (original) => ({
  ...(await original<typeof client>()),
  isDesktop: () => false,
  request: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
});
const skill: client.Skill = {
  id: "s1",
  slug: "review",
  title: "Review",
  description: "Review code",
  example: "Try me",
  maintainer_id: "alice",
  recommended_version_id: "v1",
  archived_at: null,
  revision: 7,
};
const run = async (fn: () => Promise<void>) => fn();
const version = {
  id: "v1",
  version: "1.0.0",
  sha256: "a".repeat(64),
  release_notes: "First",
  created_at: "2026-09-08",
};
describe("cloud detail workflows", () => {
  it("exposes skill metadata editing only on initial publication", () => {
    const props = { team: "t", busy: false, run, done: vi.fn(), close: vi.fn() };
    const view = render(<PublishForm {...props} skill={skill} />);
    const labels = ["显示名称", "它解决什么问题？", "同事可以怎样使用？"];
    for (const label of labels) {
      expect(screen.getByLabelText(label)).toHaveAttribute("readonly");
    }
    expect(screen.getByLabelText("版本号")).not.toHaveAttribute("readonly");
    expect(screen.getByLabelText("本次变更")).not.toHaveAttribute("readonly");
    expect(screen.getByText(/请在技能详情中选择“编辑介绍”/)).toBeInTheDocument();

    view.rerender(<PublishForm {...props} />);
    for (const label of labels) {
      expect(screen.getByLabelText(label)).not.toHaveAttribute("readonly");
    }
    expect(screen.queryByText(/请在技能详情中选择“编辑介绍”/)).not.toBeInTheDocument();
  });
  it("validates team publish slugs before submission", () => {
    render(
      <PublishForm team="t" busy={false} run={run} done={vi.fn()} close={vi.fn()} />,
    );
    const slug = screen.getByLabelText<HTMLInputElement>("标识名称");
    for (const value of ["code-review", "7", "r".repeat(100), "double--dash"]) {
      fireEvent.change(slug, { target: { value } });
      expect(slug.checkValidity()).toBe(true);
    }
    for (const value of ["Review", "a_b", "-prefix", "a".repeat(101), "含中文", "with space"]) {
      fireEvent.change(slug, { target: { value } });
      expect(slug.validity.patternMismatch).toBe(true);
    }
  });
  it("reuses the team creation key after an ambiguous failure and renews it for changed input", async () => {
    const failure = vi.fn();
    const retryRun = async (fn: () => Promise<void>) => {
      try {
        await fn();
      } catch (error) {
        failure(error);
      }
    };
    const done = vi.fn().mockResolvedValue(undefined);
    vi.mocked(client.request)
      .mockRejectedValueOnce(new Error("connection interrupted"))
      .mockResolvedValue({ team: { id: "t" } });
    render(<TeamForms run={retryRun} done={done} />);
    fireEvent.change(screen.getByLabelText("团队名称"), {
      target: { value: "First" },
    });
    fireEvent.click(screen.getByText("创建空间"));
    await waitFor(() => expect(failure).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByText("创建空间"));
    await waitFor(() => expect(done).toHaveBeenCalledOnce());
    const calls = vi.mocked(client.request).mock.calls;
    expect(calls[0][1]?.idempotencyKey).toEqual(expect.any(String));
    expect(calls[1][1]?.idempotencyKey).toBe(calls[0][1]?.idempotencyKey);
    fireEvent.change(screen.getByLabelText("团队名称"), {
      target: { value: "Second" },
    });
    fireEvent.click(screen.getByText("创建空间"));
    await waitFor(() => expect(done).toHaveBeenCalledTimes(2));
    expect(calls[2][1]?.idempotencyKey).not.toBe(calls[0][1]?.idempotencyKey);
  });
  it("loads more versions, previews files as text and edits with current revision", async () => {
    vi.mocked(client.request).mockImplementation(async (path, options) => {
      if (options?.method === "PATCH")
        return { skill: { ...skill, title: "Updated", revision: 8 } };
      if (path.includes("/file?"))
        return { text: "<script>alert('unsafe')</script>" };
      if (path.endsWith("/files"))
        return { files: [{ path: "SKILL.md", size: 40 }] };
      if (path.includes("cursor="))
        return {
          versions: [{ ...version, id: "v2", version: "0.9.0" }],
          next_cursor: null,
        };
      if (path.includes("/versions?"))
        return { versions: [version], next_cursor: "cursor1" };
      return { skill };
    });
    render(
      <SkillDetail
        team="t1"
        initial={skill}
        userId="alice"
        owner={true}
        run={run}
        back={() => {}}
        notice={() => {}}
      />,
    );
    fireEvent.click(await screen.findByText("查看版本文件"));
    fireEvent.click(await screen.findByText("SKILL.md · 40 字节"));
    expect(
      await screen.findByText("<script>alert('unsafe')</script>"),
    ).toBeInTheDocument();
    expect(document.querySelector("script")).toBeNull();
    fireEvent.click(screen.getByText("加载更多版本"));
    expect(await screen.findByText("v0.9.0")).toBeInTheDocument();
    fireEvent.click(screen.getByText("编辑介绍"));
    fireEvent.change(screen.getByLabelText("显示名称"), {
      target: { value: "Updated" },
    });
    fireEvent.click(screen.getByText("保存介绍"));
    await waitFor(() =>
      expect(client.request).toHaveBeenCalledWith(
        "/v1/teams/t1/skills/s1",
        expect.objectContaining({
          method: "PATCH",
          ifMatch: 7,
          body: expect.objectContaining({ title: "Updated" }),
        }),
      ),
    );
    expect(
      await screen.findByRole("heading", { name: "Updated" }),
    ).toBeInTheDocument();
  });
  it("accepts link tokens and selects the accepted team", async () => {
    window.history.replaceState(null, "", "/?invite=secret-token");
    vi.mocked(client.request).mockResolvedValue({ team_id: "new-team" });
    const done = vi.fn().mockResolvedValue(undefined);
    render(<TeamForms run={run} done={done} />);
    expect(screen.getByLabelText("邀请链接或令牌")).toHaveValue("secret-token");
    fireEvent.click(screen.getByText("加入团队"));
    await waitFor(() => expect(done).toHaveBeenCalledWith("new-team"));
    expect(window.location.search).toBe("");
    expect(
      invitationToken("https://example.test/team.html?invite=another-token"),
    ).toBe("another-token");
  });
});
