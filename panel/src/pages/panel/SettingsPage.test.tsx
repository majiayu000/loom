import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SettingsPage } from "./SettingsPage";

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

it.each(["light", "github"])("resets the saved %s theme together with UI tweaks", (theme) => {
  vi.useFakeTimers();
  localStorage.setItem("loom.theme", theme);
  localStorage.setItem("loom.tweaks", JSON.stringify({ density: "compact" }));
  localStorage.setItem("loom.page", "settings");

  render(<SettingsPage live={false} mode="offline-stale" registryRoot={null} />);
  fireEvent.click(screen.getByRole("button", { name: "Reset UI preferences" }));

  expect(localStorage.getItem("loom.theme")).toBeNull();
  expect(localStorage.getItem("loom.tweaks")).toBeNull();
  expect(localStorage.getItem("loom.page")).toBe("settings");
});
