import { describe, expect, it } from "vitest";
import { resolveProjectionEdges } from "./projection_edges";

describe("projection graph edge resolution", () => {
  it("keeps each matching record in order and resolves duplicate IDs to the first node", () => {
    const first = { id: "a", x: 12 };
    const target = { id: "b", y: 22 };
    const links = [
      { skill: "a", target: "b", method: "copy" },
      { skill: "missing", target: "b", method: "copy" },
      { skill: "a", target: "missing", method: "copy" },
      { skill: "a", target: "b", method: "symlink" },
    ];
    expect(resolveProjectionEdges([first, { id: "a", x: 99 }], [target], links)).toEqual([
      { record: links[0], s: first, t: target },
      { record: links[3], s: first, t: target },
    ]);
  });

  it("does not rescan layout node IDs for each edge", () => {
    let reads = 0;
    const n = 256;
    const nodes = Array.from({ length: n }, (_, i) => ({
      get id() { reads++; return String(i); },
    }));
    const links = Array.from({ length: n }, (_, i) => ({ skill: String(i), target: String(n - i - 1) }));
    expect(resolveProjectionEdges(nodes, nodes, links)).toHaveLength(n);
    expect(reads).toBeLessThanOrEqual(4 * n);
  });
});
