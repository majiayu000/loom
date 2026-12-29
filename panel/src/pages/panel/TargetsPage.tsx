import { useEffect, useRef, useState } from "react";
import type { Ownership, Skill, Target } from "../../lib/types";
import { AgentAvatar } from "../../components/panel/AgentAvatar";
import { MutationBanner } from "../../components/panel/MutationBanner";
import { PlusIcon } from "../../components/icons/nav_icons";
import { TargetAddForm } from "../../components/panel/forms/TargetAddForm";
import { api, type TargetShowPayload } from "../../lib/api/client";
import { useApiQuery } from "../../lib/useApiQuery";
import { useMutation } from "../../lib/useMutation";

const OWNERSHIP_TOOLTIP: Record<Ownership, string> = {
  managed: "managed: Loom owns this directory; writes projections.",
  observed: "observed: Loom only reads; use for self-edited dirs.",
  external: "external: hands-off; listed only.",
  unknown: "unknown: backend returned an unrecognized ownership value.",
};

interface TargetsPageProps {
  targets: Target[];
  skills: Skill[];
  selectedTarget: string | null;
  onSelectTarget: (id: string) => void;
  onRemoveTarget: (id: string) => void;
  onMutation: () => void;
  readOnly: boolean;
  mutationVersion: number;
  requestAdd?: number | null;
  onRequestAddHandled?: () => void;
}

export function TargetsPage({
  targets,
  skills,
  selectedTarget,
  onSelectTarget,
  onRemoveTarget,
  onMutation,
  readOnly,
  mutationVersion,
  requestAdd,
  onRequestAddHandled,
}: TargetsPageProps) {
  const [addOpen, setAddOpen] = useState(false);
  const handledAddRequest = useRef<number | null>(null);
  const sel = targets.find((t) => t.id === selectedTarget) ?? null;
  const observedSkillsForSelected = sel
    ? skills.filter((skill) => skill.observedTargetIds?.includes(sel.id))
    : [];
  const importObserved = useMutation();
  const observedTargets = targets.filter((t) => t.ownership === "observed");
  const showObservedImport = observedTargets.length > 0 && (
    skills.length === 0 || skills.some((skill) =>
      skill.sourceStatus === "missing" &&
      observedTargets.some((target) => skill.observedTargetIds?.includes(target.id)),
    )
  );

  useEffect(() => {
    if (readOnly) setAddOpen(false);
  }, [readOnly]);

  useEffect(() => {
    if (requestAdd == null || handledAddRequest.current === requestAdd) return;
    handledAddRequest.current = requestAdd;
    onRequestAddHandled?.();
    if (!readOnly) setAddOpen(true);
  }, [requestAdd, readOnly, onRequestAddHandled]);

  return (
    <>
      <div className="page-header">
        <div className="title-block">
          <h1>Targets</h1>
          <div className="subtitle">
            Agent skill directories Loom knows about. Ownership determines whether Loom writes, reads, or stays
            hands-off.
          </div>
        </div>
        <div className="header-actions">
          <button type="button"
            className="btn primary"
            onClick={() => setAddOpen((v) => !v)}
            disabled={readOnly}
            title={readOnly ? "registry offline" : undefined}
          >
            <PlusIcon /> {addOpen ? "close" : "target add"}
          </button>
        </div>
      </div>
      <div className="page-body">
        {addOpen && (
          <TargetAddForm
            onCancel={() => setAddOpen(false)}
            onSuccess={() => {
              setAddOpen(false);
              onMutation();
            }}
          />
        )}
        {showObservedImport && (
          <div className="card" style={{ marginBottom: 16 }}>
            <div className="card-head">
              <h3>Observed skills</h3>
              <span className="badge warn">
                {observedTargets.length} observed target{observedTargets.length === 1 ? "" : "s"}
              </span>
            </div>
            <div className="card-body observed-import-panel">
              <div>
                <div style={{ color: "var(--ink-0)", fontSize: 13, marginBottom: 4 }}>
                  Import observed skills into the registry.
                </div>
                <div style={{ color: "var(--ink-2)", fontSize: 12 }}>
                  Import creates managed registry skills from observed target directories. Nothing is imported until
                  you choose this action.
                </div>
              </div>
              <button type="button"
                className="btn primary"
                onClick={() => importObserved.run("import observed skills", () => api.skillImportObserved(), onMutation)}
                disabled={readOnly || importObserved.busy}
                title={readOnly ? "registry offline" : undefined}
              >
                <PlusIcon /> {importObserved.busy ? "Importing..." : "Import observed skills"}
              </button>
              <MutationBanner state={importObserved} />
            </div>
          </div>
        )}
        {targets.length === 0 ? (
          <div className="empty-panel">
            <div className="empty-panel-title">No targets connected</div>
            <div className="empty-panel-copy">
              Add an agent skill directory before creating bindings or applying projections. Targets can be managed,
              observed, or external depending on how much write access Loom should have.
            </div>
            <ul className="empty-panel-list">
              <li>Managed targets receive projected skills from matching bindings.</li>
              <li>Observed targets show inventory without letting Loom write files.</li>
              <li>External targets stay visible as context only.</li>
            </ul>
            <div className="empty-panel-actions">
              <button type="button"
                className="btn primary"
                onClick={() => setAddOpen(true)}
                disabled={readOnly}
                title={readOnly ? "registry offline" : undefined}
              >
                <PlusIcon /> Add target
              </button>
            </div>
          </div>
        ) : (
          <div className="target-grid">
            {targets.map((t) => {
              const isSel = selectedTarget === t.id;
              const inbound = skills.filter((s) => s.targets.includes(t.id)).length;
              const observedCount = t.observedSkills ?? 0;
              const projectedCount = t.projectedSkills ?? t.skills;
              return (
                <button
                  type="button"
                  key={t.id}
                  className="card target-card-button"
                  style={{ cursor: "pointer", borderColor: isSel ? "var(--accent)" : "var(--line)" }}
                  aria-pressed={isSel}
                  onClick={() => onSelectTarget(t.id)}
                >
                  <div style={{ padding: "14px 16px", display: "flex", alignItems: "center", gap: 12 }}>
                    <AgentAvatar agent={t.agent} size={32} radius={8} />
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 14, color: "var(--ink-0)", fontWeight: 500 }}>
                        {t.agent}
                        <span style={{ color: "var(--ink-3)" }}> / </span>
                        {t.profile}
                      </div>
                      <div className="mono" style={{ fontSize: 11, color: "var(--ink-2)", marginTop: 2 }}>
                        {t.path}
                      </div>
                    </div>
                    <span className={`chip ${t.ownership}`} title={OWNERSHIP_TOOLTIP[t.ownership]}>
                      <span className="dot" />
                      {t.ownership}
                    </span>
                    <span className="chip" title="agent adapter source">
                      {t.agentSource ?? "unknown"}
                    </span>
                  </div>
                  <div
                    style={{
                      padding: "10px 16px",
                      borderTop: "1px solid var(--line-soft)",
                      display: "flex",
                      gap: 18,
                      fontSize: 11.5,
                      color: "var(--ink-2)",
                    }}
                  >
                    <span>
                      <b style={{ color: "var(--ink-0)" }}>{observedCount}</b> observed skills
                    </span>
                    <span>
                      <b style={{ color: "var(--ink-0)" }}>{projectedCount}</b> projected
                    </span>
                    <span>
                      <b style={{ color: "var(--ink-0)" }}>{inbound}</b> inbound bindings
                    </span>
                    <span style={{ marginLeft: "auto", color: "var(--ink-3)" }}>synced {t.lastSync}</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
        {sel && (
          <div className="card" style={{ marginTop: 16 }}>
            <div className="card-head">
              <h3>
                {sel.agent}/{sel.profile}
                <span className="mono" style={{ color: "var(--ink-3)", marginLeft: 8, fontSize: 12 }}>
                  {sel.id}
                </span>
              </h3>
              <span className={`chip ${sel.ownership}`} title={OWNERSHIP_TOOLTIP[sel.ownership]}>
                <span className="dot" />
                {sel.ownership}
              </span>
              <span className="chip" title="agent adapter source">
                {sel.agentSource ?? "unknown"}
              </span>
            </div>
            <div className="card-body">
              <ObservedSkillList skills={observedSkillsForSelected} />
              <TargetDetail
                target={sel}
                readOnly={readOnly}
                onMutation={onMutation}
                mutationVersion={mutationVersion}
                onRemoved={onRemoveTarget}
              />
            </div>
          </div>
        )}
      </div>
    </>
  );
}

function ObservedSkillList({ skills }: { skills: Skill[] }) {
  const visibleSkills = skills.slice(0, 24);
  const remaining = skills.length - visibleSkills.length;

  return (
    <div style={{ marginBottom: 18 }}>
      <div className="section-title">Observed skills in this target</div>
      {skills.length === 0 ? (
        <div className="empty">No observed skill imports are linked to this target yet.</div>
      ) : (
        <>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 8,
              marginTop: 10,
            }}
          >
            {visibleSkills.map((skill) => (
              <span key={skill.id} className="badge">
                {skill.name}
              </span>
            ))}
          </div>
          {remaining > 0 && (
            <div className="hint" style={{ marginTop: 10 }}>
              +{remaining} more observed skill{remaining === 1 ? "" : "s"}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function TargetDetail({
  target,
  readOnly,
  onMutation,
  mutationVersion,
  onRemoved,
}: {
  target: Target;
  readOnly: boolean;
  onMutation: () => void;
  mutationVersion: number;
  onRemoved: (id: string) => void;
}) {
  const state = useApiQuery<NonNullable<TargetShowPayload["data"]>>(
    async (signal) => {
      const res = await api.targetShow(target.id, signal);
      if (!res.ok || !res.data) {
        throw new Error(res.error?.message ?? "target fetch returned ok=false");
      }
      return res.data;
    },
    [target.id, mutationVersion],
    { enabled: !readOnly },
  );
  const remove = useMutation();

  const bindings = state.kind === "ready" ? state.payload.bindings ?? [] : [];
  const projections = state.kind === "ready" ? state.payload.projections ?? [] : [];
  const canRemove = !readOnly && state.kind === "ready" && bindings.length === 0;

  const runRemove = () => {
    if (!canRemove) return;
    if (!window.confirm(`Delete target ${target.id}? The target directory itself is not removed.`)) return;
    remove.run("delete target", () => api.targetRemove(target.id), () => {
      onRemoved(target.id);
      onMutation();
    });
  };

  return (
    <div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 14 }}>
        <button type="button"
          className="btn ghost danger"
          onClick={runRemove}
          disabled={!canRemove || remove.busy}
          title={
            readOnly
              ? "registry offline"
              : state.kind !== "ready"
              ? "load target details first"
              : bindings.length > 0
              ? "remove bindings that reference this target first"
              : "delete this target"
          }
        >
          {remove.busy ? "Deleting…" : "Delete target"}
        </button>
        {!readOnly && bindings.length > 0 && (
          <span className="hint">Target is referenced by {bindings.length} binding{bindings.length === 1 ? "" : "s"}.</span>
        )}
      </div>
      <MutationBanner state={remove} spacing="bottom" />
      <div className="target-detail-grid">
        <div>
          <div className="section-title">Bindings → this target</div>
          {readOnly && (
            <div className="empty">Registry offline. Start with <span className="mono">loom panel</span> to load live bindings.</div>
          )}
          {state.kind === "loading" && <div className="empty mono">loading…</div>}
          {state.kind === "error" && <div className="empty" style={{ color: "var(--err)" }}>{state.message}</div>}
          {!readOnly && state.kind === "ready" && bindings.length === 0 && <div className="empty">No bindings point here yet.</div>}
          {!readOnly && state.kind === "ready" && bindings.length > 0 && (
            <ul style={{ paddingLeft: 0, listStyle: "none" }}>
              {bindings.map((b) => (
                <li key={b.binding_id} style={{ padding: "6px 0", borderBottom: "1px solid var(--line-soft)" }}>
                  <span className="mono" style={{ color: "var(--ink-1)" }}>
                    {b.binding_id}
                  </span>
                  <span style={{ color: "var(--ink-3)", marginLeft: 8 }}>
                    {b.workspace_matcher.kind}:{b.workspace_matcher.value}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <div className="section-title">Projections realized</div>
          {readOnly && (
            <div className="empty">Registry offline. Start with <span className="mono">loom panel</span> to load live projections.</div>
          )}
          {state.kind === "loading" && <div className="empty mono">loading…</div>}
          {!readOnly && state.kind === "ready" && projections.length === 0 && (
            <div className="empty">No projections realized yet.</div>
          )}
          {!readOnly && state.kind === "ready" && projections.length > 0 && (
            <ul style={{ paddingLeft: 0, listStyle: "none" }}>
              {projections.map((p, i) => (
                <li key={i} style={{ padding: "6px 0", borderBottom: "1px solid var(--line-soft)" }}>
                  <span className="mono" style={{ color: "var(--ink-1)" }}>
                    {p.skill_id}
                  </span>
                  <span style={{ color: "var(--ink-3)", marginLeft: 8 }}>
                    {p.method} · rev {p.last_applied_rev?.slice(0, 8) ?? "—"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
