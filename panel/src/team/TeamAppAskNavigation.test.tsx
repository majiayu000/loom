import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TeamApp } from "./TeamApp";
import * as cloud from "./client";

vi.mock("./client", async (original) => ({
  ...(await original<typeof cloud>()),
  isDesktop: () => true,
  readConfig: vi.fn().mockResolvedValue({ cloud_api_url: "", auth_url: "", auth_public_key: "" }),
  native: vi.fn().mockResolvedValue({ id: "fixture-user" }),
  request: vi.fn(),
}));
afterEach(cleanup);

it("keeps the Ask selection when switching from Updates, and clears it on workspace change", async () => {
  const demo = { id: "demo", slug: "demo", title: "Demo fixture", description: "Team skill", example: "Try",
    maintainer_id: "fixture-user", recommended_version_id: null, archived_at: null, revision: 1 };
  const other = { ...demo, id: "other", slug: "other", title: "Other fixture" };
  vi.mocked(cloud.request).mockImplementation(async (path) => {
    if (path === "/v1/me/teams") return { teams: [
      { id: "one", name: "One", owner_user_id: "fixture-user" },
      { id: "two", name: "Two", owner_user_id: "fixture-user" },
    ] };
    if (path.startsWith("/v1/teams/one/skills?")) return { skills: [demo] };
    if (path.startsWith("/v1/teams/two/skills?")) return { skills: [other] };
    if (path === "/v1/teams/one/skills/demo") return { skill: demo };
    if (path.startsWith("/v1/teams/one/skills/demo/versions?")) return { versions: [] };
    throw new Error(`Unexpected request: ${path}`);
  });

  render(<TeamApp />);
  await screen.findByRole("heading", { name: demo.title });
  fireEvent.click(screen.getByRole("button", { name: /版本更新/ }));
  await screen.findByRole("heading", { name: demo.title });
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));
  const dialog = within(screen.getByRole("dialog", { name: "Ask" }));
  fireEvent.click(dialog.getByRole("button", { name: /有什么/ }));
  fireEvent.click(dialog.getByRole("button", { name: /Demo fixture/ }));
  await screen.findByRole("heading", { level: 1, name: demo.title });
  await waitFor(() => expect(screen.getByLabelText("当前工作空间")).toBeEnabled());
  fireEvent.change(screen.getByLabelText("当前工作空间"), { target: { value: "two" } });
  await screen.findByRole("heading", { name: other.title });
  expect(screen.queryByRole("heading", { level: 1, name: demo.title })).toBeNull();
  expect(cloud.request).not.toHaveBeenCalledWith("/v1/teams/two/skills/demo");
});
