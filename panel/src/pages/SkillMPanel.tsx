import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { usePanelData } from "../lib/api/usePanelData";
import { api } from "../lib/api/client";
import type { Health } from "../generated/Health";
import type { Op, PanelPageKey, Skill, Target } from "../lib/types";
import { useMutation } from "../lib/useMutation";
import { MutationBanner } from "../components/panel/MutationBanner";
import { BindingAddForm } from "../components/panel/forms/BindingAddForm";
import { TargetAddForm } from "../components/panel/forms/TargetAddForm";
import { FirstRunPage } from "./panel/FirstRunPage";
import { DoctorPage } from "./panel/DoctorPage";
import { OperationLogRow } from "./OperationLogRow";
import { SkillMAuditHistory } from "./SkillMAuditHistory";
import { SkillMDetail } from "./SkillMDetail";
import { AutomationWorkbench } from "../automation/AutomationWorkbench";
import { loadSkillMPreferences, saveSkillMPreferences } from "../lib/skillm_prefs";
import {
  operationActionLabel,
  operationDetailParts,
  operationStatusLabel,
  operationSubjectLabel,
} from "../lib/operation_labels";

type SkillMPage = PanelPageKey | "market" | "forge";
type ToastKind = "ok" | "err" | "info" | "sync";
type Confirm = { label: string; action: string; title: string; scope: string; undo: string; impact: string; count?: number; fn: () => Promise<unknown>; tone?: "danger" | "sync" };

interface Toast {
  id: string;
  kind: ToastKind;
  text: string;
}

const iconPath: Record<string, string> = {
  dash: "M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z",
  lib: "M4 4h4v16H4zM10 4h4v16h-4zM16.5 4.5l4 1-3.5 15-4-1z",
  target: "M12 2v4M12 18v4M2 12h4M18 12h4M8 12a4 4 0 1 0 8 0 4 4 0 0 0-8 0",
  branch: "M6 3v12M6 15a3 3 0 103 3M18 9a3 3 0 10-3-3M18 9a9 9 0 01-9 9",
  graph: "M5 5a2 2 0 104 0 2 2 0 10-4 0M15 12a2 2 0 104 0 2 2 0 10-4 0M7 19a2 2 0 104 0 2 2 0 10-4 0M7.5 6.5l8 4.5M9.5 17.5l6-4.5",
  ops: "M4 6h10M4 12h7M4 18h10M17 7l2.5 2.5L17 12M19 16l-2.5 2.5L14 16",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7v5l3.5 2",
  sync: "M21 12a9 9 0 01-15.5 6.2M3 12a9 9 0 0115.5-6.2M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4",
  gear: "M12 8a4 4 0 100 8 4 4 0 000-8zM19 12a7 7 0 00-.1-1.2l2.1-1.6-2-3.4-2.4 1a7 7 0 00-2.1-1.2L14 3h-4l-.5 2.6a7 7 0 00-2.1 1.2l-2.4-1-2 3.4 2.1 1.6A7 7 0 005 12a7 7 0 00.1 1.2L3 14.8l2 3.4 2.4-1a7 7 0 002.1 1.2L10 21h4l.5-2.6a7 7 0 002.1-1.2l2.4 1 2-3.4-2.1-1.6A7 7 0 0019 12z",
  search: "M10.5 3a7.5 7.5 0 105.3 12.8L21 21l-1.5 1.5-5.2-5.2A7.5 7.5 0 1010.5 3z",
  term: "M4 5h16v14H4zM7 9l3 3-3 3M12 15h5",
  plus: "M12 5v14M5 12h14",
  x: "M6 6l12 12M18 6L6 18",
  check: "M5 12l4 4L19 6",
  dl: "M12 3v12M7 10l5 5 5-5M5 21h14",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7zm10 3a3 3 0 100-6 3 3 0 000 6z",
  bolt: "M13 2L4 14h6l-1 8 9-12h-6z",
  market: "M4 7l2-4h12l2 4M4 7h16v3a3 3 0 01-6 0 3 3 0 01-4 0 3 3 0 01-6 0V7zM5 13v8h14v-8",
  forge: "M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8z",
};

const pages: Array<{ id: SkillMPage; icon: string; label: string; group: "build" | "ops"; preview?: true }> = [
  { id: "overview", icon: "dash", label: "Overview", group: "build" },
  { id: "skills", icon: "lib", label: "Skills", group: "build" },
  { id: "targets", icon: "target", label: "Targets", group: "build" },
  { id: "bindings", icon: "branch", label: "Bindings", group: "build" },
  { id: "projections", icon: "graph", label: "Projections", group: "build" },
  { id: "ops", icon: "ops", label: "Activity", group: "build" },
  { id: "history", icon: "clock", label: "Audit log", group: "ops" },
  { id: "sync", icon: "sync", label: "Git sync", group: "ops" },
  { id: "doctor", icon: "shield", label: "Doctor", group: "ops" },
  { id: "settings", icon: "gear", label: "Settings", group: "ops" },
  { id: "market", icon: "market", label: "Market", group: "ops" },
  { id: "forge", icon: "forge", label: "Workbench", group: "ops" },
];

const agentMeta: Record<string, { name: string; short: string; color: string }> = {
  claude: { name: "Claude Code", short: "CC", color: "#d97757" },
  codex: { name: "Codex", short: "CX", color: "#19c37d" },
  cursor: { name: "Cursor", short: "CU", color: "#8b8bf5" },
  windsurf: { name: "Windsurf", short: "WS", color: "#58b2dc" },
  cline: { name: "Cline", short: "CL", color: "#8b5cf6" },
  copilot: { name: "Copilot", short: "CP", color: "#22c55e" },
  aider: { name: "Aider", short: "AD", color: "#f97316" },
  opencode: { name: "OpenCode", short: "OC", color: "#06b6d4" },
  "gemini-cli": { name: "Gemini CLI", short: "GM", color: "#4285f4" },
  goose: { name: "Goose", short: "GO", color: "#a855f7" },
};

function initialView(): SkillMPage {
  if (typeof window === "undefined") return "overview";
  const candidate = new URL(window.location.href).searchParams.get("view");
  return pages.some((page) => page.id === candidate) ? (candidate as SkillMPage) : "overview";
}

function Icon({ d, size = 18 }: { d: string; size?: number }) {
  return (
    <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={iconPath[d] ?? d} />
    </svg>
  );
}

function Glyph({ children }: { children: string }) {
  return <span className="sm-glyph">{children.slice(0, 2).toUpperCase()}</span>;
}

function shortName(value: string) {
  return value.replace(/^target_/, "").replace(/_/g, " ").slice(0, 34);
}

function sourceLabel(skill: Skill) {
  if (skill.observedImported) return "observed";
  if (skill.sourceStatus === "missing") return "missing";
  if (skill.sourceStatus === "non-compliant") return "non-compliant";
  return "registry";
}

function sourceStatusLabel(skill: Skill) {
  return skill.observedImported ? "observed-only" : skill.sourceStatus;
}

function liveConnectionCopy(live: ReturnType<typeof usePanelData>) {
  if (live.mode === "loading") return "正在连接注册表";
  if (live.live) return "工作区已连接";
  if (live.apiReachable) return "API 可达，注册表降级";
  return "API offline";
}

function agentsForSkill(skill: Skill, targets: Target[]) {
  const ids = new Set([...skill.targets, ...(skill.observedTargetIds ?? [])]);
  return targets.filter((target) => ids.has(target.id)).map((target) => target.agent);
}

function registryLabel(root: string | null) {
  return root?.replace(/^\/Users\/[^/]+/, "~") ?? "~/.loom-registry";
}

function panelHostLabel() {
  if (typeof window === "undefined") return "local panel";
  return window.location.host || "local panel";
}

function statusText(ok: boolean, warn: boolean) {
  if (!ok) return "需修复";
  if (warn) return "有告警";
  return "可操作";
}

function operationTone(status: Op["status"]) {
  if (status === "ok") return "done";
  if (status === "err") return "failed";
  return "pending";
}

function pendingQueueCount(live: ReturnType<typeof usePanelData>) {
  return live.operationCounts?.actionable_operations ?? Math.max(live.queuedWriteCount, live.ops.filter((op) => op.status === "pending").length);
}

function methodTone(method: string) {
  if (method === "materialize") return "var(--acc1)";
  if (method === "copy") return "var(--acc2)";
  if (method === "symlink") return "var(--acc3)";
  return "var(--faint)";
}

const PROJECTION_PAGE_SIZE = 12;
const HEATMAP_WEEKS = 26;
const HEATMAP_DAYS = HEATMAP_WEEKS * 7;
const DAY_MS = 86_400_000;

type SkillMetric = { skill: Skill; ops: number; edges: number; targets: number };

function opTimestamp(op: Op): number | null {
  const value = op.updatedAt ?? op.createdAt;
  if (!value) return null;
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? null : timestamp;
}

// A UTC-midnight key for the browser's local calendar date, not an event timestamp.
function heatmapDay(timestamp: number) {
  const offset = new Date(timestamp).getTimezoneOffset() * 60_000;
  return Math.floor((timestamp - offset) / DAY_MS) * DAY_MS;
}

function heatmapWindow(now = Date.now()) {
  const today = heatmapDay(now);
  const start = today - (new Date(today).getUTCDay() + (HEATMAP_WEEKS - 1) * 7) * DAY_MS;
  return { start, end: start + HEATMAP_DAYS * DAY_MS };
}

function heatmapLabels(start: number) {
  return Array.from({ length: 6 }, (_, index) => {
    const date = new Date(start + Math.round((index * (HEATMAP_WEEKS - 1)) / 5) * 7 * DAY_MS);
    return `${date.getUTCMonth() + 1}月`;
  });
}

function opSkillKeys(op: Op) {
  return op.skill
    .split(",")
    .map((part) => part.trim().replace(/@\S+$/, ""))
    .filter(Boolean);
}

function buildSkillMetrics(skills: Skill[], ops: Op[]): SkillMetric[] {
  const knownSkills = new Set(skills.map((skill) => skill.name));
  const opCounts = new Map<string, number>();
  for (const op of ops) {
    if (opTimestamp(op) === null) continue;
    for (const name of opSkillKeys(op)) {
      if (knownSkills.has(name)) opCounts.set(name, (opCounts.get(name) ?? 0) + 1);
    }
  }
  return skills
    .map((skill) => ({
      skill,
      ops: opCounts.get(skill.name) ?? 0,
      edges: skill.projectionCount + skill.bindingCount,
      targets: skill.targets.length + (skill.observedTargetIds?.length ?? 0),
    }))
    .sort((a, b) => b.ops - a.ops || b.edges - a.edges || b.targets - a.targets || a.skill.name.localeCompare(b.skill.name));
}

export function SkillMPanel() {
  const live = usePanelData();
  const initialPrefs = useMemo(loadSkillMPreferences, []);
  const [view, setView] = useState<SkillMPage>(initialView);
  const [query, setQuery] = useState("");
  const [selectedSkill, setSelectedSkill] = useState<string | null>(null);
  const [selectedTarget, setSelectedTarget] = useState<string | null>(null);
  const [selectedBinding, setSelectedBinding] = useState<string | null>(null);
  const [targetAddOpen, setTargetAddOpen] = useState(false);
  const [bindingAddOpen, setBindingAddOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [termOpen, setTermOpen] = useState(false);
  const [tweaksOpen, setTweaksOpen] = useState(false);
  const [dark, setDark] = useState(initialPrefs.dark);
  const [density, setDensity] = useState(initialPrefs.density);
  const [accent, setAccent] = useState(initialPrefs.accent);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const confirmCancelRef = useRef<HTMLButtonElement>(null);

  const counts = useMemo(() => {
    const failedOps = live.ops.filter((op) => op.status === "err").length;
    const drifted = live.projections.filter((p) => p.observed_drift || p.health === "drifted").length;
    const pending = pendingQueueCount(live);
    return { failedOps, drifted, pending, attention: failedOps + drifted + pending };
  }, [live]);

  const filteredSkills = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return live.skills;
    return live.skills.filter((skill) => {
      return (
        skill.name.toLowerCase().includes(q) ||
        (skill.description ?? "").toLowerCase().includes(q) ||
        skill.tag.toLowerCase().includes(q)
      );
    });
  }, [live.skills, query]);

  const selected = live.skills.find((skill) => skill.name === selectedSkill) ?? filteredSkills[0] ?? null;

  const go = (page: SkillMPage) => {
    setView(page);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("view", page);
      window.history.replaceState(null, "", url);
    }
  };

  const toast = (kind: ToastKind, text: string) => {
    const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
    setToasts((items) => [...items, { id, kind, text }]);
    window.setTimeout(() => setToasts((items) => items.filter((item) => item.id !== id)), 3200);
  };

  const runAction = async (label: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      toast("ok", `${label} completed`);
      live.refetch();
    } catch (error) {
      toast("err", error instanceof Error ? error.message : String(error));
    }
  };
  const commitAction = async () => {
    const action = confirm;
    if (!action) return;
    setConfirm(null);
    await runAction(action.label, action.fn);
  };

  const openSkill = (name: string) => { setSelectedSkill(live.skills.find((skill) => skill.id === name || skill.name === name)?.name ?? name); go("skills"); setPaletteOpen(false); };
  const openTarget = (id: string) => { setSelectedTarget(id); go("targets"); setPaletteOpen(false); };
  const openBinding = (id: string) => { setSelectedBinding(id); go("bindings"); setPaletteOpen(false); };
  const openAdd = (kind: "target" | "binding") => {
    if (live.mode !== "live" || (kind === "binding" && live.targets.length === 0)) return;
    if (kind === "target") { setTargetAddOpen(true); go("targets"); }
    else { setBindingAddOpen(true); go("bindings"); }
    setPaletteOpen(false);
  };
  const openSync = (kind: "pull" | "push") => {
    if (live.mode !== "live" || !(live.remote?.configured || live.remote?.url || live.remote?.remote)) return;
    go("sync");
    setPaletteOpen(false);
    setConfirm(syncConfirmation(live, kind));
  };

  const trapConfirmFocus = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Tab") return;
    const controls = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
    if (controls.length === 0) return;
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen(true);
      } else if (event.ctrlKey && event.key === "`") {
        event.preventDefault();
        setTermOpen((open) => !open);
      } else if (event.key === "Escape") {
        setPaletteOpen(false);
        setTermOpen(false);
        setConfirm(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!confirm) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    confirmCancelRef.current?.focus();
    return () => previous?.focus();
  }, [confirm]);

  useEffect(() => {
    saveSkillMPreferences({ dark, density, accent });
  }, [accent, dark, density]);

  return (
    <div
      className={`sm-app ${dark ? "dark" : "light"} den-${density}`}
      style={{ "--acc1": accent[0], "--acc2": accent[1], "--acc3": accent[2], "--glow": "0.72" } as CSSProperties}
    >
      <div className="sm-particles skillm-grid-bg" aria-hidden="true" />
      <div className="sm-frame">
        <ActivityRail view={view} counts={{ ...counts, skills: live.skills.length, targets: live.targets.length, bindings: live.bindings.length, projections: live.projections.length }} onGo={go} onTerm={() => setTermOpen((open) => !open)} />
        <main className="sm-main" data-screen-label={view}>
          {live.mode === "first-run" ? (
            <div className="view view-first-run"><FirstRunPage registryRoot={live.registryRoot} onReady={live.refetch} /></div>
          ) : (
            <>
              {view === "overview" && <Overview live={live} counts={counts} go={go} openSkill={openSkill} />}
              {view === "skills" && <Skills skills={live.skills} targets={live.targets} query={query} setQuery={setQuery} selected={selected} setSelectedSkill={setSelectedSkill} convergenceSupported={live.backendCapabilities?.skill_convergence?.apply === true} onApplied={live.refetch} readOnly={live.mode !== "live"} />}
              {(view === "targets" || view === "bindings" || view === "projections") && <Plane live={live} tab={view} go={go} selectedTarget={selectedTarget} selectedBinding={selectedBinding} targetAddOpen={targetAddOpen} setTargetAddOpen={setTargetAddOpen} bindingAddOpen={bindingAddOpen} setBindingAddOpen={setBindingAddOpen} />}
              {(view === "ops" || view === "history") && <Ops live={live} history={view === "history"} go={go} confirm={setConfirm} openSkill={openSkill} openTarget={openTarget} openBinding={openBinding} />}
              {view === "sync" && <Sync live={live} confirm={setConfirm} />}
              {view === "doctor" && <Doctor live={live} go={go} />}
              {view === "settings" && <Settings live={live} dark={dark} setDark={setDark} density={density} setDensity={setDensity} accent={accent} setAccent={setAccent} />}
              {view === "market" && <AutomationWorkbench initialAction="catalog_search" execute={api.automation} readOnly={live.mode !== "live"} />}
              {view === "forge" && <AutomationWorkbench execute={api.automation} readOnly={live.mode !== "live"} />}
            </>
          )}
          {termOpen && <Terminal live={live} close={() => setTermOpen(false)} />}
        </main>
      </div>
      <StatusBar live={live} counts={counts} dark={dark} setDark={setDark} onSync={() => go("sync")} onTerm={() => setTermOpen((open) => !open)} onTweaks={() => setTweaksOpen((open) => !open)} />
      {paletteOpen && <Palette live={live} go={(page) => { go(page); setPaletteOpen(false); }} openSkill={openSkill} openTarget={openTarget} openBinding={openBinding} openAdd={openAdd} openSync={openSync} close={() => setPaletteOpen(false)} />}
      {tweaksOpen && <Tweaks dark={dark} setDark={setDark} density={density} setDensity={setDensity} accent={accent} setAccent={setAccent} close={() => setTweaksOpen(false)} />}
      {confirm && (
        <div className="sm-veil">
          <section
            className={`action-confirm ${confirm.tone === "danger" ? "danger" : ""}`}
            role="dialog"
            aria-modal="true"
            aria-label={confirm.title}
            onKeyDown={trapConfirmFocus}
          >
            <div className="ac-head">
              <span className="ac-icon"><Icon d={confirm.tone === "danger" ? "x" : "sync"} /></span>
              <div><h2>{confirm.title}</h2><p>{confirm.label}</p></div>
              <button type="button" className="btn-icon" aria-label="关闭确认" onClick={() => setConfirm(null)}><Icon d="x" /></button>
            </div>
            <dl className="ac-facts">
              <div><dt>Affected scope</dt><dd>{confirm.scope}</dd></div>
              {typeof confirm.count === "number" && <div><dt>Queued count</dt><dd><b>{confirm.count}</b> queued</dd></div>}
              <div><dt>Reversibility</dt><dd>{confirm.undo}</dd></div>
              <div><dt>Impact</dt><dd>{confirm.impact}</dd></div>
            </dl>
            <div className="ac-actions">
              <button ref={confirmCancelRef} type="button" className="btn-ghost sm" onClick={() => setConfirm(null)}>取消</button>
              <button type="button" className={confirm.tone === "danger" ? "btn-ghost sm danger" : "btn-grad sm"} onClick={commitAction}>{confirm.action}</button>
            </div>
          </section>
        </div>
      )}
      <Toasts items={toasts} dismiss={(id) => setToasts((items) => items.filter((item) => item.id !== id))} />
    </div>
  );
}

function ActivityRail({ view, counts, onGo, onTerm }: { view: SkillMPage; counts: Record<string, number>; onGo: (page: SkillMPage) => void; onTerm: () => void }) {
  return (
    <nav className="sm-actbar">
      <div className="logo" title="Loom"><span>L</span></div>
      <div className="nav-items">
        {(["build", "ops"] as const).map((group) => (
          <div key={group} className="nav-group">
            <span className="nav-grouplabel">{group === "build" ? "BUILD" : "OPS"}</span>
            {pages.filter((page) => page.group === group).map((page) => {
              const count = page.id === "skills" ? counts.skills : page.id === "targets" ? counts.targets : page.id === "bindings" ? counts.bindings : page.id === "projections" ? counts.projections : page.id === "ops" ? counts.attention : 0;
              return (
                <button type="button" key={page.id} className={`act ${view === page.id ? "on" : ""} ${page.preview ? "preview" : ""}`} title={page.preview ? `${page.label} · Preview · not connected` : page.label} aria-label={page.preview ? `${page.label} Preview not connected` : page.label} onClick={() => onGo(page.id)}>
                  <Icon d={page.icon} size={20} />
                  <span className="act-label">{page.label}</span>{page.preview && <span className="act-preview">Preview</span>}
                  {count > 0 && <span className={`act-count ${page.id === "ops" ? "attn" : ""}`}>{count}</span>}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <div className="nav-bottom">
        <button type="button" className="act" title="Terminal" onClick={onTerm}><Icon d="term" size={20} /></button>
      </div>
    </nav>
  );
}

function Overview({ live, counts, go, openSkill }: { live: ReturnType<typeof usePanelData>; counts: { failedOps: number; drifted: number; pending: number; attention: number }; go: (page: SkillMPage) => void; openSkill: (name: string) => void }) {
  const ownership = tally(live.targets.map((target) => target.ownership));
  const methods = tally(live.projections.map((projection) => projection.method));
  const health = tally(live.projections.map((projection) => projection.health));
  const failed = counts.failedOps;
  const root = registryLabel(live.registryRoot);
  const topSkills = useMemo(() => buildSkillMetrics(live.skills, live.ops).slice(0, 6), [live.skills, live.ops]);
  const maxSkillOps = Math.max(0, ...topSkills.map((item) => item.ops));
  const maxSkillEdges = Math.max(0, ...topSkills.map((item) => item.edges));
  const skillBarBase = maxSkillOps > 0 ? maxSkillOps : maxSkillEdges;
  const skillBarValue = (item: SkillMetric) => (maxSkillOps > 0 ? item.ops : item.edges);
  return (
    <div className="view view-dash">
      <header className="dash-hero">
        <div>
          <div className="hero-kicker">注册表 · {statusText(live.live, counts.attention > 0 || live.warnings.length > 0)}</div>
          <h1><em>{root}</em></h1>
          <p>{live.mode} · {liveConnectionCopy(live)} · registry transport {live.convergence?.registry_transport.state ?? live.remote?.sync_state ?? "LOCAL_ONLY"} · projection {live.convergence?.projections.state ?? "unknown"} · visibility {live.convergence?.visibility.state ?? "unknown"}</p>
        </div>
        <div className="hero-orb"><span /><span /><span /><span className="orb-core" /></div>
      </header>
      <section className="stat-row">
        <Stat label="Skills" value={live.skills.length} sub={`${live.skills.filter((s) => s.observedImported).length} observed · ${live.skills.filter((s) => s.sourceStatus === "present").length} present`} icon="lib" onClick={() => go("skills")} />
        <Stat label="Targets" value={live.targets.length} sub={`${ownership.managed ?? 0} managed · ${ownership.observed ?? 0} observed`} icon="target" onClick={() => go("targets")} />
        <Stat label="Bindings" value={live.bindings.length} sub="matcher -> target" icon="branch" onClick={() => go("bindings")} />
        <Stat label="Projections" value={live.projections.length} sub={`${health.healthy ?? 0} healthy · ${counts.drifted} drift · ${counts.pending} pending`} icon="graph" hot={counts.drifted === 0} onClick={() => go("projections")} />
      </section>
      {live.error && <div className="dash-attn"><div className="da-text"><span className="da-fail"><b>API</b>{live.error}</span></div></div>}
      {live.warnings.length > 0 && <div className="dash-attn"><div className="da-text">{live.warnings.slice(0, 3).map((warning) => <span key={warning}><b>warning</b>{warning}</span>)}</div></div>}
      {(counts.pending || failed || counts.drifted) ? (
        <div className="dash-attn">
          <span className="da-text">
            {counts.drifted ? <span><b>{counts.drifted}</b> 投影漂移</span> : null}
            {counts.pending ? <span><b>{counts.pending}</b> pending</span> : null}
            {failed ? <span className="da-fail"><b>{failed}</b> 失败</span> : null}
          </span>
          <div className="da-acts">
            <button type="button" className="da-link" onClick={() => go("ops")}>Activity {"->"}</button>
            <button type="button" className="da-link" onClick={() => go("doctor")}>Doctor {"->"}</button>
          </div>
        </div>
      ) : null}
      <div className="dash-grid">
        <section className="panel">
          <div className="panel-head"><h3><Icon d="bolt" />用量活跃度</h3><span className="panel-hint">ops.created_at / updated_at · 近 26 周</span></div>
          <Heatmap ops={live.ops} />
        </section>
        <section className="panel">
          <div className="panel-head"><h3><Icon d="lib" />Skill 真实统计</h3><button type="button" className="link-btn" onClick={() => go("skills")}>查看 {"->"}</button></div>
          <div className="ov-topskills">
            {live.skills.length > 0 && maxSkillOps === 0 && <div className="ovts-note">当前没有 skill usage ops；条形只按真实 registry edges 显示。</div>}
            {topSkills.map((item, index) => (
              <button type="button" className="ovts-row" key={item.skill.name} onClick={() => openSkill(item.skill.name)}>
                <span className="ovts-rank">{index + 1}</span>
                <span className="ovts-name">{item.skill.name}</span>
                <span className="ovts-bar"><i style={{ width: `${skillBarBase > 0 ? (skillBarValue(item) / skillBarBase) * 100 : 0}%`, background: maxSkillOps > 0 ? "var(--grad)" : "color-mix(in oklch,var(--acc3) 60%,var(--bg2))" }} /></span>
                <span className="ovts-n">{item.ops} ops · {item.edges} edges</span>
              </button>
            ))}
            {live.skills.length === 0 && <div className="panel-empty">No skills from live registry yet.</div>}
          </div>
        </section>
        <section className="panel">
          <div className="panel-head"><h3><Icon d="graph" />投影健康 / 方式</h3><button type="button" className="link-btn" onClick={() => go("projections")}>查看 {"->"}</button></div>
          <HealthBars health={health} total={Math.max(1, live.projections.length)} />
          <div className="ov-methods">
            {(["symlink", "copy", "materialize"] as const).map((method) => <div className="ovm" key={method}><MethodTag method={method} /><b>{methods[method] ?? 0}</b></div>)}
          </div>
        </section>
        <section className="panel">
          <div className="panel-head"><h3><Icon d="target" />Target 归属</h3><button type="button" className="link-btn" onClick={() => go("targets")}>查看 {"->"}</button></div>
          <div className="ov-own">
            {(["managed", "observed", "external"] as const).map((own) => (
              <div className="ovo-row" key={own}>
                <span className="ovo-badge" style={{ "--oc": own === "managed" ? "var(--ok)" : own === "observed" ? "var(--acc3)" : "var(--faint)" } as CSSProperties}>{own}</span>
                <span className="ovo-hint">{own === "managed" ? "loom 可写" : own === "observed" ? "只读监控" : "外部目录"}</span>
                <span className="ovo-n">{ownership[own] ?? 0}</span>
              </div>
            ))}
          </div>
          <div className="ov-own-note"><Icon d="eye" size={13} />当前 registry 只有 observed target 时，binding/projection 为空是正常状态。</div>
        </section>
      </div>
    </div>
  );
}

function Heatmap({ ops }: { ops: Op[] }) {
  const { start, end } = heatmapWindow();
  const cells = Array.from({ length: HEATMAP_DAYS }, () => ({ count: 0, failed: false }));
  let stamped = 0;
  let inRange = 0;
  for (const op of ops) {
    const timestamp = opTimestamp(op);
    if (timestamp === null) continue;
    stamped += 1;
    const day = heatmapDay(timestamp);
    if (day < start || day >= end) continue;
    const index = (day - start) / DAY_MS;
    const cell = cells[index];
    if (!cell) continue;
    cell.count += 1;
    cell.failed ||= op.status === "err";
    inRange += 1;
  }
  const max = Math.max(0, ...cells.map((cell) => cell.count));
  const labels = heatmapLabels(start);
  const colors = ["var(--hm0)", "color-mix(in oklch,var(--acc3) 32%,var(--bg2))", "color-mix(in oklch,var(--acc3) 65%,var(--bg2))", "var(--acc3)"];
  const colorFor = (count: number) => colors[count === 0 || max === 0 ? 0 : Math.max(1, Math.ceil((count / max) * 3))] ?? colors[0];
  return (
    <div className="hm-wrap">
      <div className="hm-months">{labels.map((m, index) => <span key={`${m}-${index}`}>{m}</span>)}</div>
      <div className="hm-grid">{Array.from({ length: 26 }, (_, col) => <div className="hm-col" key={col}>{Array.from({ length: 7 }, (_, row) => {
        const index = col * 7 + row;
        const cell = cells[index] ?? { count: 0, failed: false };
        const date = new Date(start + index * DAY_MS).toISOString().slice(0, 10);
        return <i className="hm-cell" key={row} title={`${date}: ${cell.count} ops`} style={{ background: colorFor(cell.count), boxShadow: cell.failed ? "0 0 0 1px var(--warn)" : "none" }} />;
      })}</div>)}</div>
      <div className="hm-foot"><span>{inRange > 0 ? <>近 26 周 · <b>{inRange}</b> 条真实 ops 时间戳</> : "近 26 周没有可统计 ops 时间戳"}</span><span className="hm-leg">有效 {stamped}/{ops.length} <i /><i style={{ background: colors[1] }} /><i style={{ background: colors[2] }} /><i style={{ background: colors[3] }} /> 多</span></div>
    </div>
  );
}

function HealthBars({ health, total }: { health: Record<string, number>; total: number }) {
  const colors = {
    healthy: "var(--ok)",
    drifted: "var(--warn)",
    missing: "var(--err)",
    conflict: "var(--err)",
    orphaned: "var(--warn)",
  } satisfies Record<Health, string>;
  return (
    <div className="ov-health">
      {Object.entries(colors).map(([key, color]) => {
        const n = health[key] ?? 0;
        return <div key={key} className="ovh-row"><span className="ovh-label" style={{ color }}>{key}</span><span className="ovh-track"><i style={{ width: `${(n / total) * 100}%`, background: color, boxShadow: n ? `0 0 8px ${color}` : "none" }} /></span><b>{n}</b></div>;
      })}
    </div>
  );
}

function MethodTag({ method }: { method: string }) {
  return <span className={`method-tag m-${method}`}><Icon d={method === "materialize" ? "forge" : method === "copy" ? "lib" : "branch"} size={11} />{method}</span>;
}

function Stat({ label, value, sub, icon, hot, onClick }: { label: string; value: number | string; sub: string; icon: string; hot?: boolean; onClick?: () => void }) {
  return (
    <button type="button" className={`stat-card link ${hot ? "hot" : ""}`} onClick={onClick}>
      <div className="stat-top"><Icon d={icon} />{label}</div>
      <div className="stat-val">{value}</div>
      <div className="stat-sub">{sub}</div>
    </button>
  );
}

const SKILL_PAGE_SIZE = 24;
const MAX_SKILL_NAME_BYTES = 255;

function skillImportNameError(name: string) {
  const value = name.trim();
  if (!value) return "Skill name is required.";
  if (new TextEncoder().encode(value).length > MAX_SKILL_NAME_BYTES) return `Skill name must be at most ${MAX_SKILL_NAME_BYTES} bytes.`;
  if (value === "." || value === "..") return "Skill name cannot be '.' or '..'.";
  if (!/^[A-Za-z0-9._-]+$/.test(value)) return "Use only ASCII letters, numbers, dots, underscores, or hyphens in the skill name.";
  return null;
}

function SkillImportForm({ readOnly, onCancel, onImported }: { readOnly: boolean; onCancel: () => void; onImported: (name: string) => void }) {
  const [source, setSource] = useState("");
  const [name, setName] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const mutation = useMutation();
  const sourceError = submitted && !source.trim() ? "Source is required." : null;
  const nameError = submitted ? skillImportNameError(name) : null;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitted(true);
    if (readOnly || !source.trim() || skillImportNameError(name)) return;
    const importedName = name.trim();
    void mutation.run("Import skill", () => api.skillAdd({ source: source.trim(), name: importedName }), () => onImported(importedName));
  };

  return (
    <form className="skill-import-form" aria-label="Import skill" onSubmit={submit}>
      <div className="skill-import-fields">
        <div className="skill-import-field">
          <label htmlFor="skill-import-source">Source</label>
          <input
            id="skill-import-source"
            value={source}
            onChange={(event) => setSource(event.target.value)}
            aria-invalid={sourceError ? "true" : undefined}
            aria-describedby={sourceError ? "skill-import-source-help skill-import-source-error" : "skill-import-source-help"}
            placeholder="/path/to/skill, https://… or github:owner/repo//subdir"
          />
          <p id="skill-import-source-help" className="field-hint">Local path, Git URL, or GitHub locator.</p>
          {sourceError && <p id="skill-import-source-error" className="field-error">{sourceError}</p>}
        </div>
        <div className="skill-import-field">
          <label htmlFor="skill-import-name">Skill name</label>
          <input
            id="skill-import-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            aria-invalid={nameError ? "true" : undefined}
            aria-describedby={nameError ? "skill-import-name-error" : undefined}
            placeholder="my-skill"
          />
          {nameError && <p id="skill-import-name-error" className="field-error">{nameError}</p>}
        </div>
      </div>
      <MutationBanner state={mutation} />
      <div className="skill-import-actions">
        <button type="button" className="btn-ghost sm" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn-grad sm" disabled={readOnly || mutation.busy}>{mutation.busy ? "Importing…" : "Import skill"}</button>
      </div>
    </form>
  );
}

function Skills({ skills, targets, query, setQuery, selected, setSelectedSkill, convergenceSupported, onApplied, readOnly }: { skills: Skill[]; targets: Target[]; query: string; setQuery: (value: string) => void; selected: Skill | null; setSelectedSkill: (name: string) => void; convergenceSupported: boolean; onApplied: () => void; readOnly: boolean }) {
  const [source, setSource] = useState("all");
  const [sort, setSort] = useState("name");
  const [page, setPage] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  const focusImportedRef = useRef<string | null>(null);
  const tags = Array.from(new Set(skills.map((skill) => skill.tag))).slice(0, 8);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return skills
      .filter((skill) => !q || `${skill.name} ${skill.description ?? ""} ${skill.tag}`.toLowerCase().includes(q))
      .filter((skill) => source === "all" || sourceLabel(skill) === source || skill.sourceStatus === source)
      .sort((a, b) => sort === "edges" ? b.projectionCount - a.projectionCount : sort === "bindings" ? b.bindingCount - a.bindingCount : a.name.localeCompare(b.name));
  }, [query, skills, sort, source]);
  const pageCount = Math.max(1, Math.ceil(shown.length / SKILL_PAGE_SIZE));
  const activePage = Math.min(page, pageCount - 1);
  const visibleSkills = shown.slice(activePage * SKILL_PAGE_SIZE, (activePage + 1) * SKILL_PAGE_SIZE);
  const updateQuery = (value: string) => { setQuery(value); setPage(0); };
  const updateSource = (value: string) => { setSource(value); setPage(0); };
  const updateSort = (value: string) => { setSort(value); setPage(0); };

  useEffect(() => {
    if (!focusImportedRef.current || selected?.name !== focusImportedRef.current) return;
    const importedIndex = shown.findIndex((skill) => skill.name === focusImportedRef.current);
    if (importedIndex < 0) return;
    const importedPage = Math.floor(importedIndex / SKILL_PAGE_SIZE);
    if (activePage !== importedPage) {
      setPage(importedPage);
      return;
    }
    const card = Array.from(document.querySelectorAll<HTMLElement>("[data-skill-card]")).find((element) => element.dataset.skillCard === selected.name);
    if (card) {
      card.focus();
      focusImportedRef.current = null;
    }
  }, [activePage, selected, shown]);

  return (
    <div className="view view-lib">
      <header className="view-head">
        <div><h1>技能库</h1><p>{skills.length} 个 skill · live registry inventory · 真实后端数据</p></div>
        <div className="lib-head-right"><div className="searchbox"><Icon d="search" /><input aria-label="Search skills" type="search" value={query} onChange={(event) => updateQuery(event.target.value)} placeholder="搜索 skill…（名称 / 描述 / 标签）" /><kbd>⌘K</kbd></div><button type="button" className="btn-grad sm" onClick={() => setImportOpen((open) => !open)} disabled={readOnly} title={readOnly ? "Registry data is not ready; importing is disabled." : undefined}><Icon d="plus" size={14} />Import skill</button></div>
      </header>
      {importOpen && (
        <SkillImportForm
          readOnly={readOnly}
          onCancel={() => setImportOpen(false)}
          onImported={(name) => {
            focusImportedRef.current = name;
            setQuery("");
            setSource("all");
            setSort("name");
            setPage(0);
            setSelectedSkill(name);
            setImportOpen(false);
            onApplied();
          }}
        />
      )}
      <div className="filter-bar">
        <div className="chip-group">{["all", "observed", "present", "missing", "non-compliant"].map((item) => <button type="button" key={item} className={`chip ${source === item ? "on" : ""}`} aria-pressed={source === item} onClick={() => updateSource(item)}>{item === "all" ? "全部来源" : item}</button>)}</div>
        <div className="chip-group">{tags.map((tag) => <button type="button" key={tag} className="chip" onClick={() => updateQuery(tag)}>#{tag}</button>)}</div>
        <div className="sort-group"><span className="sort-label">排序</span>{[["name", "名称"], ["edges", "投影"], ["bindings", "绑定"]].map(([id, label]) => <button type="button" key={id} className={`sort-pill ${sort === id ? "on" : ""}`} aria-pressed={sort === id} onClick={() => updateSort(id)}>{label}</button>)}</div>
      </div>
      <div className="lib-layout">
        <div className="lib-grid">
          {visibleSkills.map((skill) => {
            const targetAgents = agentsForSkill(skill, targets);
            const active = (skill.observedTargetIds?.length ?? 0) > 0 || skill.projectionCount > 0;
            const isSelected = selected?.name === skill.name;
            return (
              <button type="button"
                key={skill.name}
                className={`skill-card ${isSelected ? "sel" : ""}`}
                data-skill-card={skill.name}
                aria-pressed={isSelected}
                aria-label={`查看 ${skill.name} 详情`}
                onClick={() => setSelectedSkill(skill.name)}
              >
                <div className="sc-head"><Glyph>{skill.name}</Glyph><div className="sc-title"><h3>{skill.name}</h3><span className="sc-meta">{sourceLabel(skill)} · {skill.changed}</span></div><span className={`sc-state ${active ? "on" : ""}`}>{active ? "已连接" : "未连接"}</span></div>
                <p className="sc-desc">{skill.description || "No description observed in the registry."}</p>
                <div className="sc-signals"><span className={`sec-badge small ${skill.sourceStatus === "present" ? "verified" : "caution"}`}>{sourceStatusLabel(skill)}</span><span className="sc-cat">{skill.bindingCount} bindings</span><span className="sc-cat">{skill.projectionCount} projections</span></div>
                <div className="sc-tools">{targetAgents.slice(0, 3).map((agent) => <span key={agent} className="tool-pill on" style={{ "--tc": agentMeta[agent]?.color ?? "var(--acc2)" } as CSSProperties}><i />{agentMeta[agent]?.short ?? agent.slice(0, 2).toUpperCase()}</span>)}<span className="sc-scope">{targetAgents.length > 0 ? "real target rows" : "no target rows observed"}</span></div>
                <div className="sc-foot"><span className="sc-tags"><span className="sm-tag">#{skill.tag}</span><span className="sm-tag">{skill.latestRev}</span></span><span className="sc-calls">查看详情</span></div>
              </button>
            );
          })}
          {shown.length === 0 && <div className="lib-empty"><Icon d="lib" size={28} /><p>没有匹配当前筛选的 skill</p></div>}
        </div>
        <SkillMDetail skill={selected} convergenceSupported={convergenceSupported} onApplied={onApplied} />
      </div>
      {pageCount > 1 && <nav className="skill-pagination" aria-label="Skill pages"><span>Page {activePage + 1} of {pageCount} · showing {activePage * SKILL_PAGE_SIZE + 1}-{Math.min((activePage + 1) * SKILL_PAGE_SIZE, shown.length)} of {shown.length}</span><button type="button" aria-label="Previous skill page" disabled={activePage === 0} onClick={() => setPage(Math.max(0, activePage - 1))}>Prev</button><button type="button" aria-label="Next skill page" disabled={activePage >= pageCount - 1} onClick={() => setPage(Math.min(pageCount - 1, activePage + 1))}>Next</button></nav>}
    </div>
  );
}

function Plane({ live, tab, go, selectedTarget, selectedBinding, targetAddOpen, setTargetAddOpen, bindingAddOpen, setBindingAddOpen }: { live: ReturnType<typeof usePanelData>; tab: "targets" | "bindings" | "projections"; go: (page: SkillMPage) => void; selectedTarget: string | null; selectedBinding: string | null; targetAddOpen: boolean; setTargetAddOpen: (open: boolean) => void; bindingAddOpen: boolean; setBindingAddOpen: (open: boolean) => void }) {
  const drifts = live.projections.filter((p) => p.observed_drift || p.health === "drifted").length;
  const pending = pendingQueueCount(live);
  const panelHost = panelHostLabel();
  const [projectionPage, setProjectionPage] = useState(0);
  const [projectOpen, setProjectOpen] = useState(false);
  const readOnly = live.mode !== "live";
  const targetDetail = live.targets.find((target) => target.id === selectedTarget);
  const bindingDetail = live.bindings.find((binding) => binding.id === selectedBinding);
  const projectionPageCount = Math.max(1, Math.ceil(live.projections.length / PROJECTION_PAGE_SIZE)), activeProjectionPage = Math.min(projectionPage, projectionPageCount - 1), scopedProjections = live.projections.slice(activeProjectionPage * PROJECTION_PAGE_SIZE, activeProjectionPage * PROJECTION_PAGE_SIZE + PROJECTION_PAGE_SIZE);
  const allProjectionSkills = new Set(live.projections.map((p) => p.skill_id)), allProjectionTargets = new Set(live.projections.map((p) => p.target_id)), scopedProjectionSkills = new Set(scopedProjections.map((p) => p.skill_id)), scopedProjectionTargets = new Set(scopedProjections.map((p) => p.target_id));
  const graphSkills = live.projections.length ? live.skills.filter((skill) => scopedProjectionSkills.has(skill.name)) : live.skills, graphTargets = live.projections.length ? live.targets.filter((target) => scopedProjectionTargets.has(target.id)) : live.targets;
  const projectionScopeStats = [{ key: "skills", shown: graphSkills.length, total: live.projections.length ? live.skills.filter((skill) => allProjectionSkills.has(skill.name)).length : live.skills.length }, { key: "targets", shown: graphTargets.length, total: live.projections.length ? live.targets.filter((target) => allProjectionTargets.has(target.id)).length : live.targets.length }, { key: "projections", shown: scopedProjections.length, total: live.projections.length }].filter((item) => item.shown < item.total);
  const completeMutation = () => {
    setTargetAddOpen(false);
    setBindingAddOpen(false);
    setProjectOpen(false);
    live.refetch();
  };

  useEffect(() => {
    if (!readOnly) return;
    setTargetAddOpen(false);
    setBindingAddOpen(false);
    setProjectOpen(false);
  }, [readOnly]);

  return (
    <div className="view view-plane">
      <header className="view-head">
        <div><h1>控制平面</h1><p>把注册表里的 skill 通过 binding 投影到各 agent 目录 · symlink / copy / materialize</p></div>
        <div className="ops-head-actions">
          {tab === "targets" && <button type="button" className="btn-grad sm" disabled={readOnly} title={readOnly ? "Registry data is not ready; target creation is disabled." : undefined} onClick={() => setTargetAddOpen(!targetAddOpen)}><Icon d="plus" size={14} />{targetAddOpen ? "Close" : "New target"}</button>}
          {tab === "bindings" && <button type="button" className="btn-grad sm" disabled={readOnly || live.targets.length === 0} title={readOnly ? "Registry data is not ready; binding creation is disabled." : live.targets.length === 0 ? "Create a target before adding a binding." : undefined} onClick={() => setBindingAddOpen(!bindingAddOpen)}><Icon d="plus" size={14} />{bindingAddOpen ? "Close" : "New binding"}</button>}
          {tab === "projections" && <button type="button" className="btn-grad sm" disabled={readOnly || live.skills.length === 0 || live.bindings.length === 0} title={readOnly ? "Registry data is not ready; projection is disabled." : live.skills.length === 0 ? "Import a skill before projecting." : live.bindings.length === 0 ? "Create a binding before projecting." : undefined} onClick={() => setProjectOpen((open) => !open)}><Icon d="bolt" size={14} />{projectOpen ? "Close" : "Project skill"}</button>}
        </div>
      </header>
      <div className="reg-strip"><span className="rs-git"><Icon d="branch" size={14} />Git 注册表</span><code>{registryLabel(live.registryRoot)}</code><span className="rs-div" /><span className="rs-stat"><b>{live.skills.length}</b> skills · <b>{live.targets.length}</b> targets</span><span className="rs-div" /><span className="rs-guard"><Icon d="eye" size={12} />写保护状态 未暴露</span><span className="rs-flex" /><span className="rs-panel" title="当前 Panel 地址"><Icon d="eye" size={13} />{panelHost}</span></div>
      <div className="plane-stats">
        <button type="button" className="pstat" onClick={() => go("targets")}><span className="pstat-l">Targets</span><span className="pstat-n">{live.targets.length}</span></button>
        <button type="button" className="pstat" onClick={() => go("bindings")}><span className="pstat-l">Bindings</span><span className="pstat-n">{live.bindings.length}</span></button>
        <button type="button" className="pstat" onClick={() => go("projections")}><span className="pstat-l">Projections</span><span className="pstat-n">{live.projections.length}</span></button>
        <div className={`pstat ${drifts ? "warn" : ""}`}><span className="pstat-l">漂移</span><span className="pstat-n">{drifts}</span></div>
        <div className={`pstat ${pending ? "acc" : ""}`}><span className="pstat-l">待投影</span><span className="pstat-n">{pending}</span></div>
      </div>
      <nav className="plane-tabs">
        {([["projections", "投影关系图", "graph"], ["targets", "Targets", "target"], ["bindings", "Bindings", "branch"]] as const).map(([id, label, icon]) => <button type="button" key={id} className={`det-tab ${tab === id ? "on" : ""}`} onClick={() => go(id)}><Icon d={icon} size={14} />{label}</button>)}
        <span className="tab-flex" />
      </nav>
      {tab === "targets" && !readOnly && targetAddOpen && <div className="skillm-control-form"><TargetAddForm onCancel={() => setTargetAddOpen(false)} onSuccess={completeMutation} /></div>}
      {tab === "bindings" && !readOnly && live.targets.length > 0 && bindingAddOpen && <div className="skillm-control-form"><BindingAddForm targets={live.targets} onCancel={() => setBindingAddOpen(false)} onSuccess={completeMutation} /></div>}
      {tab === "projections" && projectOpen && <SkillMProjectForm skills={live.skills} bindings={live.bindings} readOnly={readOnly} onCancel={() => setProjectOpen(false)} onSuccess={completeMutation} />}
      {tab === "targets" && <div className="targets-grid">{live.targets.map((t) => <TargetCard key={t.id} target={t} />)}{live.targets.length === 0 && <EmptyPanel text="No target rows from backend." />}</div>}
      {tab === "targets" && targetDetail && <section className="panel related-detail" aria-label={`Target detail ${targetDetail.id}`}><h3>Target detail · {targetDetail.id}</h3><p>{targetDetail.agent} · {targetDetail.profile} · {targetDetail.ownership}</p><code>{targetDetail.path}</code></section>}
      {tab === "bindings" && <BindingsTable bindings={live.bindings} selectedBinding={selectedBinding} />}
      {tab === "bindings" && bindingDetail && <section className="panel related-detail" aria-label={`Binding detail ${bindingDetail.id}`}><h3>Binding detail · {bindingDetail.id}</h3><p>{bindingDetail.skill} → {bindingDetail.target} · {bindingDetail.policy} · {bindingDetail.method}</p><code>{bindingDetail.matcher}</code></section>}
      {tab === "projections" && (
        <section className="panel">
          <div className="panel-head projection-head"><h3><Icon d="graph" />Projection graph</h3><div className="projection-scope-controls"><span className="panel-hint">{scopedProjections.length} of {live.projections.length} edges</span>{projectionPageCount > 1 && <div className="scope-pager"><button type="button" aria-label="Previous projection page" disabled={activeProjectionPage === 0} onClick={() => setProjectionPage(Math.max(0, activeProjectionPage - 1))}>Prev</button><span>Page {activeProjectionPage + 1} of {projectionPageCount}</span><button type="button" aria-label="Next projection page" disabled={activeProjectionPage >= projectionPageCount - 1} onClick={() => setProjectionPage(Math.min(projectionPageCount - 1, activeProjectionPage + 1))}>Next</button></div>}</div></div>
          {projectionScopeStats.length > 0 && <div className="scope-disclosure">{projectionScopeStats.map((item) => <span key={item.key}>displaying {item.shown} of {item.total} {item.key}</span>)}</div>}
          <ProjectionGraph skills={graphSkills} targets={graphTargets} projections={scopedProjections} />
          <DataGrid columns={["skill", "target", "method", "health", "rev"]} rows={scopedProjections.map((p) => [p.skill_id, shortName(p.target_id), p.method, p.health, p.last_applied_rev?.slice(0, 8) || "—"])} />
        </section>
      )}
    </div>
  );
}

function SkillMProjectForm({
  skills,
  bindings,
  readOnly,
  onCancel,
  onSuccess,
}: {
  skills: Skill[];
  bindings: ReturnType<typeof usePanelData>["bindings"];
  readOnly: boolean;
  onCancel: () => void;
  onSuccess: () => void;
}) {
  const [skill, setSkill] = useState(skills[0]?.name ?? "");
  const [bindingId, setBindingId] = useState(bindings[0]?.id ?? "");
  const [method, setMethod] = useState<"symlink" | "copy" | "materialize">("symlink");
  const [reviewing, setReviewing] = useState(false);
  const mutation = useMutation();
  const binding = bindings.find((item) => item.id === bindingId) ?? null;
  const ready = Boolean(skill && binding && !readOnly && !mutation.busy);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!ready || !binding) return;
    if (!reviewing) {
      setReviewing(true);
      return;
    }
    void mutation.run(
      "Project skill",
      () => api.project({ skill, binding: binding.id, target: binding.target, method }),
      onSuccess,
    );
  };

  const changeSkill = (value: string) => {
    setSkill(value);
    setReviewing(false);
  };
  const changeBinding = (value: string) => {
    setBindingId(value);
    setReviewing(false);
  };
  const changeMethod = (value: "symlink" | "copy" | "materialize") => {
    setMethod(value);
    setReviewing(false);
  };

  return (
    <form className="skill-import-form skillm-project-form" aria-label="Project skill" onSubmit={submit}>
      <div className="skill-import-fields">
        <div className="skill-import-field">
          <label htmlFor="skillm-project-skill">Skill</label>
          <select id="skillm-project-skill" value={skill} onChange={(event) => changeSkill(event.target.value)}>
            {skills.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}
          </select>
        </div>
        <div className="skill-import-field">
          <label htmlFor="skillm-project-binding">Binding</label>
          <select id="skillm-project-binding" value={bindingId} onChange={(event) => changeBinding(event.target.value)}>
            {bindings.map((item) => <option key={item.id} value={item.id}>{item.id} · {item.target}</option>)}
          </select>
        </div>
        <div className="skill-import-field">
          <label htmlFor="skillm-project-method">Projection method</label>
          <select id="skillm-project-method" value={method} onChange={(event) => changeMethod(event.target.value as "symlink" | "copy" | "materialize")}>
            <option value="symlink">symlink</option>
            <option value="copy">copy</option>
            <option value="materialize">materialize</option>
          </select>
        </div>
      </div>
      {reviewing && binding && (
        <div className="projection-review" role="status">
          Review: project <b>{skill}</b> through <b>{binding.id}</b> into <b>{binding.target}</b> using <b>{method}</b>. This writes the target projection and records an auditable operation.
        </div>
      )}
      <MutationBanner state={mutation} />
      {!ready && !mutation.busy && <p className="field-hint">Import a skill and create a binding before projecting. Registry data must be live.</p>}
      <div className="skill-import-actions">
        <button type="button" className="btn-ghost sm" onClick={onCancel} disabled={mutation.busy}>Cancel</button>
        <button type="submit" className="btn-grad sm" disabled={!ready}>{mutation.busy ? "Projecting…" : reviewing ? "Confirm projection" : "Review projection"}</button>
      </div>
    </form>
  );
}

function TargetCard({ target }: { target: Target }) {
  const meta = agentMeta[target.agent] ?? { name: target.agent, short: target.agent.slice(0, 2).toUpperCase(), color: "var(--acc2)" };
  const projectionCount = target.projectedSkills;
  return <article className="target-card" style={{ "--ac": meta.color } as CSSProperties}><div className="tc-head"><span className="tc-agent" style={{ background: meta.color }}>{meta.short}</span><div className="tc-title"><h3>{meta.name}</h3><code>{target.path}</code></div><OwnBadge ownership={target.ownership} /></div><div className="tc-meta"><span>profile <b>{target.profile}</b></span><span>{typeof projectionCount === "number" ? `${projectionCount} 个投影` : "投影数未知"}</span><span className="mini-state">同步状态未验证</span></div></article>;
}

function OwnBadge({ ownership }: { ownership: string }) {
  const color = ownership === "managed" ? "var(--ok)" : ownership === "observed" ? "var(--acc3)" : "var(--faint)";
  return <span className={`own-badge own-${ownership}`} style={{ "--oc": color } as CSSProperties}><Icon d={ownership === "managed" ? "check" : "eye"} size={12} />{ownership}</span>;
}

function BindingsTable({ bindings, selectedBinding }: { bindings: ReturnType<typeof usePanelData>["bindings"]; selectedBinding: string | null }) {
  return <div className="bindings-table"><div className="bt-head"><span>Skill</span><span>Policy</span><span>Matcher</span><span>Target</span><span>方式</span><span>Status</span></div>{bindings.map((b) => <div className="bt-row" data-selected={b.id === selectedBinding ? "true" : undefined} key={b.id}><span className="bt-skill"><Glyph>{b.skill}</Glyph>{b.skill}</span><span className="bt-agent"><i />{b.policy}</span><span className="bt-matcher"><b>{b.matcher.split(":")[0]}</b><code>{b.matcher.split(":").slice(1).join(":") || "—"}</code></span><span className="bt-target"><code>{shortName(b.target)}</code></span><span><MethodTag method={b.method} /></span><span className="bt-act"><span className="mini-state">configured</span></span></div>)}{bindings.length === 0 && <div className="panel-empty">No bindings yet. Create a real binding before Loom can materialize projections.</div>}</div>;
}

function DataGrid({ columns, rows }: { columns: string[]; rows: Array<Array<string | number>> }) {
  return <div className="skillm-table panel"><table><thead><tr>{columns.map((column) => <th key={column}>{column}</th>)}</tr></thead><tbody>{rows.map((row, index) => <tr key={index}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody></table>{rows.length === 0 && <div className="panel-empty">No live rows.</div>}</div>;
}

function ProjectionGraph({ skills, targets, projections = [] }: { skills: Skill[]; targets: Target[]; projections?: ReturnType<typeof usePanelData>["projections"] }) {
  const graphHeight = Math.max(260, skills.length * 35 + 20, targets.length * 40 + 20);
  return (
    <div className="plane-graph skillm-mini-graph">
      <div className="pg-cols"><span>注册表 Skill 源</span><span>投影方式</span><span>Target 目录</span></div>
      <div className="skillm-graph-grid">
        <div>{skills.map((skill) => <div className="pg-node-row" key={skill.name}><Glyph>{skill.name}</Glyph><span>{skill.name}</span></div>)}</div>
        <svg viewBox={`0 0 500 ${graphHeight}`} className="proj-svg" style={{ height: graphHeight }} aria-hidden="true">
          {projections.map((projection) => {
            const skillIndex = Math.max(0, skills.findIndex((skill) => skill.name === projection.skill_id));
            const targetIndex = Math.max(0, targets.findIndex((target) => target.id === projection.target_id));
            const y = 24 + skillIndex * 35, ty = 24 + Math.max(targetIndex, 0) * 40;
            return <path key={projection.instance_id} d={`M20 ${y} C180 ${y}, 300 ${ty}, 480 ${ty}`} className="proj-edge" stroke={methodTone(projection.method)} />;
          })}
        </svg>
        <div>{targets.map((target) => <div className="pg-node-row target" key={target.id}><span className="tc-agent">{target.agent.slice(0, 2).toUpperCase()}</span><span>{target.path}</span></div>)}</div>
      </div>
      {projections.length === 0 && <div className="panel-empty">No live projection edges yet. The graph is showing inventory columns only.</div>}
    </div>
  );
}

function EmptyPanel({ text }: { text: string }) {
  return <div className="panel"><div className="panel-empty">{text}</div></div>;
}

function Ops({ live, history, go, confirm, openSkill, openTarget, openBinding }: { live: ReturnType<typeof usePanelData>; history: boolean; go: (page: SkillMPage) => void; confirm: (action: Confirm) => void; openSkill: (name: string) => void; openTarget: (id: string) => void; openBinding: (id: string) => void }) {
  const counts = live.operationCounts;
  const queue = counts ? live.ops.filter((op) => op.actionable) : live.ops.filter((op) => op.status !== "ok");
  const queueCount = counts?.actionable_operations ?? Math.max(queue.length, live.queuedWriteCount);
  const rows = history ? live.ops : queue;
  const readOnly = live.mode !== "live";
  const readOnlyReason = readOnly ? "Registry data is not ready; operation mutations are disabled." : undefined;
  return (
    <div className="view view-ops">
      <header className="view-head">
        <div><h1>Ops &amp; 审计</h1><p>每条命令都来自 live API · 可重放、可诊断、可清理</p></div>
        <div className="ops-head-actions"><button type="button" className="btn-ghost sm" disabled={readOnly} title={readOnlyReason} onClick={() => confirm({ label: "Purge ops", action: "确认清理", title: "清理 Ops 队列？", scope: `当前本地 Ops 队列 · ${queueCount} 条待处理/失败，${live.ops.length} 条可见记录`, undo: "不可自动撤销；清理后只能依赖底层审计归档或重新执行命令恢复上下文。", impact: "将调用 Ops purge API，移除当前队列上下文并刷新面板数据。", tone: "danger", fn: api.opsPurge })}><Icon d="x" />purge</button><button type="button" className="btn-grad sm" disabled={readOnly} title={readOnlyReason} onClick={() => confirm({ label: "Replay queued ops", action: "确认重放", title: "重放 Ops 队列？", scope: "当前本地 Ops 待处理/失败队列", count: queueCount, undo: "重放调度本身不能撤销；每条结果会继续进入操作记录。", impact: "将调用 Ops retry API，重试 pending/failed 操作，可能触发后续投影、同步或写入效果。", tone: "sync", fn: api.opsRetry })}><Icon d="sync" />replay 队列</button></div>
      </header>
      <div className="ops-stats">{[["可执行操作", counts?.actionable_operations], ["本地 journal", counts?.local_journal_events], ["待推送 history", counts?.unpushed_history_events], ["仅本地 history", counts?.local_only_history_events]].map(([label, value]) => <div className="pstat" key={label}><span className="pstat-l">{label}</span><span className="pstat-n">{value ?? "—"}</span></div>)}</div>
      <nav className="plane-tabs">{([["ops", "待处理队列"], ["history", "审计历史"]] as const).map(([id, label]) => <button type="button" key={id} className={`det-tab ${(history ? "history" : "ops") === id ? "on" : ""}`} onClick={() => go(id)}><Icon d={id === "history" ? "clock" : "ops"} size={14} />{label}{id === "ops" && queueCount ? <span className="tab-count">{queueCount}</span> : null}</button>)}<span className="tab-flex" /></nav>
      {history ? <SkillMAuditHistory live={live.live} refreshKey={live.lastUpdated} skills={live.skills} targets={live.targets} bindings={live.bindings} onOpenSkill={openSkill} onOpenTarget={openTarget} onOpenBinding={openBinding} /> : <section className="ops-table">{rows.map((op) => <OperationLogRow key={op.id} op={op} />)}{rows.length === 0 && <div className="ops-empty"><Icon d="check" size={26} /><p>队列已清空 · 没有待处理或失败的操作</p></div>}</section>}
    </div>
  );
}

function syncConfirmation(live: ReturnType<typeof usePanelData>, kind: "pull" | "push" | "replay"): Confirm {
  const remoteLabel = live.remote?.url || live.remote?.remote || "local-only registry";
  const operationBacklog = live.operationCounts?.actionable_operations ?? live.remote?.operation_backlog ?? live.queuedWriteCount;
  const action = kind === "pull" ? api.syncPull : kind === "push" ? api.syncPush : api.syncReplay;
  const title = kind === "pull" ? "拉取远端注册表？" : kind === "push" ? "推送本地注册表？" : "重放同步队列？";
  const impact = kind === "pull"
    ? "将调用 Sync pull API，把远端注册表变更合并到本地工作区。"
    : kind === "push"
      ? "将调用 Sync push API，把本地注册表提交发布到已配置远端。"
      : "将调用 Sync replay API，重试同步队列并可能更新本地注册表同步状态。";
  return {
    label: `Sync ${kind}`,
    action: kind === "pull" ? "确认拉取" : kind === "push" ? "确认推送" : "确认重放",
    title,
    scope: `Git sync · ${remoteLabel}`,
    count: kind === "replay" ? operationBacklog : undefined,
    undo: kind === "push" ? "远端更新不能由面板自动撤销；需要后续提交或 Git 恢复。" : "同步调度本身不能撤销；结果会写入审计事件。",
    impact,
    tone: "sync",
    fn: action,
  };
}

function Sync({ live, confirm }: { live: ReturnType<typeof usePanelData>; confirm: (action: Confirm) => void }) {
  const remote = live.remote;
  const remoteConfigured = Boolean(remote?.configured || remote?.url || remote?.remote);
  const readOnly = live.mode !== "live";
  const remoteDisabledReason = readOnly
    ? "Registry data is not ready; sync mutations are disabled."
    : !remoteConfigured
      ? "Configure a Git remote before pulling or pushing."
      : undefined;
  const syncOps = live.ops.filter((op) => op.kind.startsWith("sync."));
  const operationBacklog = live.operationCounts?.actionable_operations ?? remote?.operation_backlog ?? live.queuedWriteCount;
  const requestSync = (kind: "pull" | "push" | "replay") => confirm(syncConfirmation(live, kind));
  return (
    <div className="view view-sync">
      <header className="view-head">
        <div><h1>注册表同步</h1><p>Git 支撑 · push / pull / replay · remote 为空时保持 local-only</p></div>
        <div className="ops-head-actions">
          <button type="button" className="btn-ghost sm" disabled={Boolean(remoteDisabledReason)} title={remoteDisabledReason} onClick={() => requestSync("pull")}><Icon d="dl" size={14} />pull</button>
          <button type="button" className="btn-ghost sm" disabled={Boolean(remoteDisabledReason)} title={remoteDisabledReason} onClick={() => requestSync("push")}><Icon d="branch" size={14} />push</button>
          <button type="button" className="btn-grad sm" disabled={readOnly} title={readOnly ? remoteDisabledReason : undefined} onClick={() => requestSync("replay")}><Icon d="sync" />replay</button>
        </div>
      </header>
      {remoteDisabledReason && <div className="sync-disabled-reason" role="status">{remoteDisabledReason}</div>}
      <div className="reg-strip"><span className="rs-git"><Icon d="branch" size={14} />remote origin</span><code>{remote?.url || remote?.remote || "not configured"}</code><span className="rs-div" /><span className="rs-stat">registry transport <b>{live.convergence?.registry_transport.state ?? remote?.sync_state ?? "local_only"}</b></span><span className="rs-div" /><span className="rs-stat">projection <b>{live.convergence?.projections.state ?? "unknown"}</b></span><span className="rs-div" /><span className="rs-stat">visibility <b>{live.convergence?.visibility.state ?? "unknown"}</b></span><span className="rs-div" /><span className="rs-stat">backlog <b>{operationBacklog}</b></span><span className="rs-flex" /><span className="rs-panel"><Icon d="sync" size={13} />{remoteConfigured ? "remote configured" : "local only"}</span></div>
      <div className="ops-stats">{[["可执行操作", live.operationCounts?.actionable_operations], ["本地 journal", live.operationCounts?.local_journal_events], ["待推送 history", live.operationCounts?.unpushed_history_events], ["仅本地 history", live.operationCounts?.local_only_history_events]].map(([label, value]) => <div className="pstat" key={label}><span className="pstat-l">{label}</span><span className="pstat-n">{value ?? "—"}</span></div>)}</div>
      <div className="sync-grid">
        <section className="panel sync-topo-panel"><div className="panel-head"><h3><Icon d="sync" />注册表拓扑</h3><span className="panel-hint">{remoteConfigured ? "local -> origin" : "local only"}</span></div><svg aria-hidden="true" focusable="false" viewBox="0 0 640 300" className="sync-topo"><path className={`beam ${remoteConfigured ? "on" : ""}`} stroke="var(--acc3)" d="M150 220 C150 112 320 132 320 86" /><circle className="topo-cloud" cx="320" cy="78" r="34" /><text x="320" y="82" textAnchor="middle" className="topo-name">origin</text><text x="320" y="104" textAnchor="middle" className="topo-sub">{remoteConfigured ? "configured" : "not configured"}</text><circle className="topo-node self" cx="150" cy="220" r="38" /><text x="150" y="218" textAnchor="middle" className="topo-name">local</text><text x="150" y="235" textAnchor="middle" className="topo-sub">{operationBacklog} queued</text></svg></section>
        <section className="panel"><div className="panel-head"><h3><Icon d="clock" />事件流</h3><span className="panel-hint">{syncOps.length} sync events</span></div><div className="ev-stream">{syncOps.slice(0, 6).map((op) => {
          const details = operationDetailParts(op).filter((part) => !part.startsWith("id ")).slice(0, 2);
          return <div key={op.id} className={`ev-row ev-${operationTone(op.status)}`}><span className="ev-ic"><Icon d={op.status === "ok" ? "check" : op.status === "err" ? "bolt" : "sync"} size={13} /></span><span className="ev-time">{op.time}</span><span className="ev-text"><b>{operationActionLabel(op.kind)}</b><span>{operationSubjectLabel(op)}</span></span><span className="ev-dev">{details.join(" · ") || operationStatusLabel(op.status)}</span></div>;
        })}{syncOps.length === 0 && <div className="panel-empty">No sync activity yet.</div>}</div></section>
      </div>
    </div>
  );
}

function Doctor({ live, go }: { live: ReturnType<typeof usePanelData>; go: (page: SkillMPage) => void }) {
  return <div className="view view-doctor"><DoctorPage apiReachable={live.apiReachable} mode={live.mode} refreshKey={live.lastUpdated} onNavigate={(page) => go(page)} /></div>;
}

function Settings({ live, dark, setDark, density, setDensity, accent, setAccent }: { live: ReturnType<typeof usePanelData>; dark: boolean; setDark: (value: boolean) => void; density: "compact" | "regular" | "comfy"; setDensity: (value: "compact" | "regular" | "comfy") => void; accent: string[]; setAccent: (value: string[]) => void }) {
  const themes = [["#ff0080", "#7928ca", "#00d9ff"], ["#34d399", "#0ea5e9", "#a3e635"], ["#ff6b35", "#f43f5e", "#fbbf24"]];
  return (
    <div className="view view-settings">
      <header className="view-head"><div><h1>Settings</h1><p>注册表根、远端、写保护与外观 · 与 loom workspace 配置一致</p></div></header>
      <section className="set-card"><div className="set-row"><div className="set-k"><h4>Registry root</h4><p>Git 支撑的注册表所在目录</p></div><code className="set-v">{registryLabel(live.registryRoot)}</code></div><div className="set-row"><div className="set-k"><h4>Remote origin</h4><p>团队注册表推送地址</p></div><code className="set-v">{live.remote?.url ?? live.remote?.remote ?? "not configured"}</code></div><div className="set-row"><div className="set-k"><h4>写保护</h4><p>当前 API 未暴露该配置状态</p></div><code className="set-v">未暴露</code></div></section>
      <section className="set-card"><div className="set-cardhead"><h3>Agent directories ({live.agentDirs.length})</h3><span>来自 workspace/info.agent_dirs</span></div><div className="set-agents">{live.agentDirs.map((dir) => <span key={`${dir.agent}-${dir.path}`} className="set-agent" title={dir.path}><span className="tc-agent" style={{ background: agentMeta[dir.agent]?.color }}>{agentMeta[dir.agent]?.short ?? dir.agent.slice(0, 2).toUpperCase()}</span>{dir.agent}<code>{dir.env_var ?? "no env"}</code></span>)}</div>{live.agentDirs.length === 0 && <div className="panel-empty">workspace/info 没有返回 agent_dirs。</div>}</section>
      <section className="set-card"><div className="set-cardhead"><h3>外观</h3><span>本机偏好</span></div>
        <div className="set-row"><div className="set-k"><h4>Theme</h4><p>深色模式</p></div><Switch label="切换深色模式" on={dark} onChange={setDark} /></div>
        <div className="set-row"><div className="set-k"><h4>Accent</h4><p>Neon / Aurora / Sunset</p></div><div className="twk-chips">{themes.map((theme, index) => <button type="button" key={theme.join("")} className="twk-chip" aria-label={`选择配色 ${index + 1}`} data-on={theme.join("") === accent.join("") ? "1" : "0"} onClick={() => setAccent(theme)}>{theme.map((color) => <i key={color} style={{ background: color }} />)}</button>)}</div></div>
        <div className="set-row"><div className="set-k"><h4>Density</h4><p>Layout spacing</p></div><div className="twk-radio">{(["compact", "regular", "comfy"] as const).map((value) => <button type="button" key={value} data-on={density === value ? "1" : "0"} onClick={() => setDensity(value)}>{value}</button>)}</div></div>
      </section>
    </div>
  );
}

function Switch({ on, onChange, label = "切换开关" }: { on: boolean; onChange: (value: boolean) => void; label?: string }) {
  return <button type="button" className={`sm-switch ${on ? "on" : ""}`} role="switch" aria-label={label} aria-checked={on} onClick={() => onChange(!on)}><span className="knob" /></button>;
}

function Terminal({ live, close }: { live: ReturnType<typeof usePanelData>; close: () => void }) {
  return (
    <div className="sm-terminal">
      <div className="term-head"><span><Icon d="term" /> TERMINAL - read-only preview</span><button type="button" className="btn-icon" aria-label="关闭终端预览" onClick={close}><Icon d="x" /></button></div>
      <div className="term-body"><p>SkillM Terminal - read-only preview</p><p><b>$</b> loom workspace status</p><p>{live.mode === "loading" ? "loading registry" : live.live ? "registry live" : live.error ?? "offline"} · {live.skills.length} skills · {live.targets.length} targets · {live.queuedWriteCount} queued</p></div>
      <div className="term-note"><span>只读命令预览</span><code>help · ls · doctor · sync</code></div>
    </div>
  );
}

function Palette({ live, go, openSkill, openTarget, openBinding, openAdd, openSync, close }: { live: ReturnType<typeof usePanelData>; go: (page: SkillMPage) => void; openSkill: (name: string) => void; openTarget: (id: string) => void; openBinding: (id: string) => void; openAdd: (kind: "target" | "binding") => void; openSync: (kind: "pull" | "push") => void; close: () => void }) {
  const [filter, setFilter] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const q = filter.trim().toLowerCase();
  const filteredPages = pages.filter((page) => !q || `${page.label} ${page.group} ${page.preview ? "preview not connected" : ""}`.toLowerCase().includes(q));
  const filteredSkills = live.skills.filter((skill) => !q || `${skill.name} ${skill.tag} ${skill.description ?? ""}`.toLowerCase().includes(q)).slice(0, 8);
  const filteredTargets = live.targets.filter((target) => !q || `${target.id} ${target.agent} ${target.path}`.toLowerCase().includes(q)).slice(0, 8);
  const filteredBindings = live.bindings.filter((binding) => !q || `${binding.id} ${binding.skill} ${binding.target} ${binding.matcher}`.toLowerCase().includes(q)).slice(0, 8);
  const readOnlyReason = live.mode !== "live" ? "Registry data is not ready; mutations are disabled." : undefined;
  const addBindingReason = readOnlyReason ?? (live.targets.length === 0 ? "Create a target before adding a binding." : undefined);
  const syncReason = readOnlyReason ?? (!(live.remote?.configured || live.remote?.url || live.remote?.remote) ? "Configure a Git remote before pulling or pushing." : undefined);
  const actions = [
    { label: "New target", run: () => openAdd("target"), reason: readOnlyReason },
    { label: "New binding", run: () => openAdd("binding"), reason: addBindingReason },
    { label: "Sync pull", run: () => openSync("pull"), reason: syncReason },
    { label: "Sync push", run: () => openSync("push"), reason: syncReason },
  ].filter((action) => !q || action.label.toLowerCase().includes(q));

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  return (
    <div className="sm-veil">
      <div className="cmd-pal" role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="cmd-search"><Icon d="search" /><input ref={inputRef} value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="搜索页面、对象或操作" aria-label="搜索命令" /><button type="button" className="btn-icon" aria-label="关闭命令面板" onClick={close}><Icon d="x" /></button></div>
        <div className="cmd-list">
          {filteredPages.map((page) => <button type="button" key={page.id} className={`cmd-item ${page.preview ? "preview" : ""}`} aria-label={page.preview ? `Go to ${page.label} Preview not connected` : `Go to ${page.label}`} onClick={() => go(page.id)}><Icon d={page.icon} />Go to {page.label}<span>{page.preview ? "Preview · not connected" : page.group}</span></button>)}
          {filteredSkills.map((skill) => <button type="button" key={skill.name} className="cmd-item" onClick={() => openSkill(skill.name)}><Icon d="eye" />Open {skill.name}<span>{sourceLabel(skill)}</span></button>)}
          {filteredTargets.map((target) => <button type="button" key={target.id} className="cmd-item" onClick={() => openTarget(target.id)}><Icon d="target" />Open target {target.id}<span>{target.agent}</span></button>)}
          {filteredBindings.map((binding) => <button type="button" key={binding.id} className="cmd-item" onClick={() => openBinding(binding.id)}><Icon d="branch" />Open binding {binding.id}<span>{binding.skill} → {binding.target}</span></button>)}
          {actions.map((action) => <button type="button" key={action.label} className="cmd-item" aria-label={action.label} disabled={Boolean(action.reason)} title={action.reason} onClick={action.run}><Icon d="bolt" />{action.label}<span>{action.reason ?? "action"}</span></button>)}
          {filteredPages.length + filteredSkills.length + filteredTargets.length + filteredBindings.length + actions.length === 0 ? <div className="panel-empty">没有匹配的命令。</div> : null}
        </div>
      </div>
    </div>
  );
}

function Tweaks({ dark, setDark, density, setDensity, accent, setAccent, close }: { dark: boolean; setDark: (value: boolean) => void; density: "compact" | "regular" | "comfy"; setDensity: (value: "compact" | "regular" | "comfy") => void; accent: string[]; setAccent: (value: string[]) => void; close: () => void }) {
  const themes = [["#ff0080", "#7928ca", "#00d9ff"], ["#34d399", "#0ea5e9", "#a3e635"], ["#ff6b35", "#f43f5e", "#fbbf24"]];
  return (
    <aside className="twk-panel skillm-tweaks">
      <div className="twk-hd"><b>Tweaks</b><button type="button" className="twk-x" aria-label="关闭 Tweaks" onClick={close}>×</button></div>
      <div className="twk-body">
        <div className="twk-sect">视觉方向</div>
        <div className="twk-row"><div className="twk-lbl"><span>配色（Neon / Aurora / Sunset）</span></div><div className="twk-chips">{themes.map((theme, index) => <button type="button" key={theme.join("")} className="twk-chip" aria-label={`选择配色 ${index + 1}`} data-on={theme.join("") === accent.join("") ? "1" : "0"} onClick={() => setAccent(theme)}>{theme.map((color) => <i key={color} style={{ background: color }} />)}</button>)}</div></div>
        <div className="twk-row twk-row-h"><div className="twk-lbl"><span>深色模式</span></div><Switch label="切换深色模式" on={dark} onChange={setDark} /></div>
        <div className="twk-sect">布局</div>
        <div className="twk-radio">{(["compact", "regular", "comfy"] as const).map((value) => <button type="button" key={value} data-on={density === value ? "1" : "0"} onClick={() => setDensity(value)}>{value}</button>)}</div>
      </div>
    </aside>
  );
}

function Toasts({ items, dismiss }: { items: Toast[]; dismiss: (id: string) => void }) {
  return <div className="sm-toasts">{items.map((toast) => <button type="button" key={toast.id} className={`sm-toast ${toast.kind}`} onClick={() => dismiss(toast.id)}><Icon d={toast.kind === "err" ? "x" : "bolt"} />{toast.text}</button>)}</div>;
}

function StatusBar({ live, counts, dark, setDark, onSync, onTerm, onTweaks }: { live: ReturnType<typeof usePanelData>; counts: { pending: number; drifted: number }; dark: boolean; setDark: (value: boolean) => void; onSync: () => void; onTerm: () => void; onTweaks: () => void }) {
  return (
    <footer className="sm-statusbar">
      <button type="button" className="sb-item sb-sync" onClick={onSync}><Icon d="sync" size={14} />{live.remote?.sync_state ?? "local"}</button>
      <span className="sb-item">{live.mode === "loading" ? "加载中" : live.live ? "已同步" : "offline"} · {live.lastUpdated ? "刚刚" : "pending"}</span>
      <span className="sb-item warn">{counts.drifted} drift · {counts.pending} queued</span>
      <span className="sb-flex" />
      <button type="button" className="sb-item" onClick={onTerm}><Icon d="term" size={14} />terminal</button>
      <button type="button" className="sb-item" onClick={() => setDark(!dark)}>{dark ? "dark" : "light"}</button>
      <button type="button" className="sb-item" onClick={onTweaks}><Icon d="gear" size={14} />tweaks</button>
      <span className="sb-ver">Loom Panel</span>
    </footer>
  );
}

function tally(values: string[]) {
  return values.reduce<Record<string, number>>((acc, value) => {
    acc[value] = (acc[value] ?? 0) + 1;
    return acc;
  }, {});
}
