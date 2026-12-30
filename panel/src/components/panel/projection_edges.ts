function indexByFirstId<T extends { id: string }>(nodes: T[]): Map<string, T> {
  const index = new Map<string, T>();
  for (const node of nodes) {
    const id = node.id;
    if (!index.has(id)) index.set(id, node);
  }
  return index;
}

export function resolveProjectionEdges<
  S extends { id: string },
  T extends { id: string },
  P extends { skill: string; target: string },
>(skills: S[], targets: T[], projections: P[]) {
  const skillById = indexByFirstId(skills);
  const targetById = indexByFirstId(targets);
  const edges: { record: P; s: S; t: T }[] = [];
  for (const record of projections) {
    const s = skillById.get(record.skill);
    const t = targetById.get(record.target);
    if (s && t) edges.push({ record, s, t });
  }
  return edges;
}
