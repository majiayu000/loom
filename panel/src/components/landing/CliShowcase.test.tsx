import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { CliShowcase } from "./CliShowcase";

it("shows the lifecycle from a saved anchor through a read-only rollback preview", () => {
  const { container } = render(<CliShowcase />);
  fireEvent.click(screen.getByRole("button", { name: "lifecycle" }));
  const lines = container.querySelector("pre")?.textContent?.split("\n") ?? [];
  expect(lines.filter((line) => line.startsWith("$ "))).toEqual([
    "$ ANCHOR=$(loom --json skill release demo-skill --anchor | jq -er '.data.tag')",
    "$ loom skill commit demo-skill --from-source",
    '$ loom skill diff demo-skill "$ANCHOR" HEAD',
    "$ loom skill release demo-skill v1.2.0",
    '$ loom skill rollback demo-skill --to "$ANCHOR" --dry-run',
  ]);
});
