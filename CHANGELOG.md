# Changelog

All notable public release changes are tracked here. Loom also publishes release
archives, checksums, and provenance details on GitHub Releases.

## Unreleased

## [0.3.0] - 2026-12-31

### Upgrade notes

- `backup restore` now requires a destination that does not exist. An existing directory is rejected even when it is empty, and `--force-empty-root` no longer overrides this.
- Usage totals can drop, because inventory sweeps are no longer counted as invocations. Events imported by earlier versions report origin `unknown`; purge and re-ingest them to classify them.
- Telemetry CSV exports have two new trailing columns, `turn_hash` and `origin`.

### Added

- CLI contract 2.2.0: imported telemetry events (schema 4) record whether the session was interactive or automated (`claude -p`, Agent SDK hosts, `codex exec`) and a hashed turn id. `telemetry report` and `skill stats` accept `--origin interactive|automated|unknown`.
- Telemetry usage excludes inventory sweeps: an agent turn that loads eight or more distinct skills is reported as `audit_sweep_reads_excluded` instead of invocations.
- Panel history records link to the skill, binding, or target they changed, and the command palette offers binding and write actions.

### Changed

- The crate is published to crates.io through trusted publishing. Versions 0.1.1 to 0.2.0 were released on GitHub only.
- Desktop and cloud dependencies are updated for RustSec advisories, including `rustls`, `rustls-webpki`, `quinn-proto`, `cookie`, and `url`.

### Fixed

- Autosave debounce now detects repeated edits to the same dirty path and rechecks content before saving.
- Backup restore preserves files written concurrently to the destination and uses atomic activation without overwriting an existing path.
- Trash restore and purge retain recovery backups and report their paths when payload rollback fails.
- Backup restore now restores optional target cache data included by `--include-target-cache`.
- Skill sources that name a Git branch resolve to that branch before checkout.
- Skill history shows release tags and uses the committer date; the skill inventory no longer lists skillset bundle releases as skills.
- Rollback previews and skill diffs show tracked and renamed paths with special characters correctly.
- Skill lint keeps indented `---` lines inside YAML block scalars.
- Skill evaluation is recorded as failed when trigger cleanup fails.
- Durable use plans report the requested scope consistently, and history repair reports whether a snapshot exists when it changes nothing.
- The Panel groups the activity heatmap by local date, shows current evaluation status and stale evidence in skill details, opens the skill selected in the overview ranking, and requires an available target when adding a binding.
- Team Studio prefers exact skill names in Ask, keeps the selected skill open across navigation, opens a workspace after creating it, validates publish slugs, clears stale activation evidence, and matches installed skills by canonical origin.
- The installer refuses to run when the binary destination is a directory.

## [0.2.0] - 2026-09-22

### Changed

- macOS desktop DMGs now go through `notarytool` and `stapler` after Tauri staples the `.app`.
- Refresh Rust and Panel tooling: `yaml-rust2` 0.13.0, `uuid` 1.26.1, `toml_edit` 0.25.15, and Biome 2.5.14. GitHub Actions `setup-node` is now v7.
- The published crate no longer includes unused illustration PNG masters. `loom-paper-weave.png` is removed; the four illustrations still shown in the app ship as WebP.

## [0.1.9] - 2026-09-17

### Added

- When `org_policy.toml` exists, mutating lifecycle commands now call the same
  org-policy evaluator and fail with `POLICY_BLOCKED` unless the actor is
  allowed or a matching approved request exists. Approvals bind to action,
  identity, command inputs, and skill source digest; `use --apply` preflights
  activate, project, target, and binding actions.
- CLI contract 2.1.0 connects the Panel and desktop skill workbench to 18 existing operations, with explicit preview and confirmation for model calls and applicable writes.
- GitHub catalog search now uses authenticated `gh`; remote previews inspect temporary checkouts and return an immutable locator without installing or executing skills.
- Add deterministic Codex/Claude plugin, npm, and GitHub Release asset bundles with native metadata verification.
- Turn instruction migration plans into reviewable extraction patches that reuse guarded apply while preserving source instructions.
- Add new-directory configuration import/export and approved local Codespaces/Remote setup apply without running scripts or connecting to remote hosts.
- CLI contract 2.0.0 adds explicit Codex CLI authoring, reviewed workflow apply with durable node outcomes and Git checkpoints, and skillset task comparisons with no-skill or single-skill baselines. Real model access remains explicit; deterministic process tests are not live model quality evidence.
- Workflow creation from a skillset now persists a read-only serial snapshot with task and previous-node result inputs. Real Codex smoke acceptance covers authoring, workflow handoff, workspace writes and checkpoints, and bundle/no-skill comparison; see `docs/plan/codex-cli-verification.md`.
- Add a constrained desktop shell, Panel team workspace, and private cloud team registry for installing and updating team artifacts with durable provenance.

### Changed

- The Linux x86_64 release binary keeps working crash backtraces while staying
  inside the existing size budget.
- macOS desktop tag builds now require Developer ID signing and notarization,
  using bundle id `com.starlight.loom`.

### Fixed

- Repair release-contract fixtures and the missing team-install command example exposed by cross-platform CI.

## [0.1.8] - 2026-08-20

### Changed

- Updated `uuid` to 1.24.1, Biome to 2.5.8,
  `@testing-library/jest-dom` to 7.0.1, and
  `@testing-library/user-event` to 14.6.4.

## [0.1.7] - 2026-08-19

### Added

- The Panel can now adopt existing skills from the use flow and exposes safer,
  accessible projection filtering and orphan cleanup controls.
- Release archives are reproducible, exercise the packaged Panel before
  publication, and verify the public installer after the GitHub release is live.

### Changed

- State persistence now uses stricter compare-and-swap checks, durable batch
  journals, serialized JSONL writes, torn-tail repair, and crash recovery for
  schema renames.
- CI now verifies Windows library tests, macOS end-to-end behavior, Panel
  coverage, embedded assets, and packaged release contracts.
- Default source builds now require Bun 1.3.14 to rebuild the embedded Panel;
  CLI-only builds must opt out with `--no-default-features`.
- Updated `thiserror`, `clap`, `@testing-library/user-event`, Biome, and Vite.

### Fixed

- Live same-host locks on Unix are no longer reaped by age.
- Managed targets now reject missing, redirected, symlinked, or multiply-owned
  roots during activation, deactivation, and reconciliation; `workspace doctor`
  reports the corresponding remediation checks.
- Panel APIs now enforce preview resource limits, report ephemeral ports
  correctly, pause polling while hidden, and preserve truthful unknown and
  actionable states.
- Cross-platform tests now normalize macOS private-path aliases and avoid
  platform-specific release size assumptions.

## [0.1.6] - 2026-08-06

### Changed

- GitHub Release archives are now the recommended one-command install path,
  with checksum verification, bundled Skill/contract data, and a live
  distribution-readiness gate.
- The production SkillM Panel now preserves target, binding, projection, and
  Git sync mutation parity while bounding large skill inventories.
- Agent-facing CLI compatibility is now independently versioned, inventoried,
  and paired with the shipped Skill through a verified release manifest.
- Release archives and Homebrew installs now carry the same binary, Skill,
  command inventory, canonical digests, and CLI contract compatibility range.
- CLI contract 1.1 inventories every public error code and the `cmd` and
  `reason` fields of structured error next actions.
- CLI contract 1.2 adds observable Gemini projection recovery guidance to the
  agent-facing capability inventory.
- CLI contract 1.3 adds immutable Skill convergence planning and reviewed plan
  digest confirmation; CLI contract 1.4 adds local Claude and Codex telemetry
  ingest planning and durable import surfaces; CLI contract 1.5 adds typed,
  digest-covered convergence input, dirty-side, and preflight evidence; CLI
  contract 1.6 adds read-only Skill lifecycle statistics.
- Registry operations journal is now the single operation-log authority for
  sync replay, ops retry/purge, history repair, and Panel operation backlog
  reads; legacy `state/pending_ops.*` runtime state is no longer used.
- CLI contract 1.9 ships the reviewed `plan converge` + digest-confirmed
  `apply` workflow through the first-party Skill and a capability-gated Panel
  surface. Install the matching binary and Skill together; older 1.x binaries
  are outside the shipped Skill's mutation range.

### Fixed

- The Panel now offers a complete skill import flow, reports first-load and
  observed-only state truthfully, and enforces zero production accessibility
  diagnostics with keyboard and reduced-motion coverage.
- Local-only registries no longer report successful journal rows and audit
  history as pending operations. CLI, doctor, Panel API, and Panel now expose
  the same four non-overlapping actionable, local-journal, unpushed-history,
  and local-only-history counters while preserving compatibility aliases.

## [0.1.5] - 2026-06-27

### Added

- Configurable agent adapters with documented provider boundaries, so operators
  can keep discovery, preview, local lockfiles, policy checks, projection, and
  audit responsibilities separate.
- Offline skill eval matrix support for repeatable skill quality checks.
- Codex active view projection spec for moving Codex from a full registry mirror
  to an explicit active runtime view.

### Fixed

- Skill eval now fails when cases fail, making quality gates actionable instead
  of silently passing incomplete runs.
- Workspace status and target flows now account for configurable adapter
  behavior.

## [0.1.4] - 2026-06-26

### Added

- Portable skill lint checks and inventory discovery commands for stricter skill
  validation before projection.
- Source provenance lockfiles and skill policy checks to make local skill
  changes auditable before they reach agent runtimes.
- Durable `loom plan use` / `loom apply` workflows for retry-safe skill setup
  plans.

### Changed

- Refactored large skill command surfaces into focused modules without changing
  the public lifecycle contract.
- Trimmed release binary size and kept the release performance budget current.

### Fixed

- Source import now skips Git metadata instead of copying nested repository
  internals into managed skill sources.
- Durable plan apply no longer echoes idempotency keys and handles replay
  failures more safely.

## [0.1.3] - 2026-06-04

### Added

- `loom skill diagnose <skill>` for read-only skill health reports covering
  source files, Git drift, bindings, targets, projections, pending queue state,
  and related registry operations.
- Panel Diagnose tab on skill detail pages, including loading/error handling and
  refresh after lifecycle mutations.

### Fixed

- Diagnose reports now surface pending queue read problems and Git/source drift
  read failures instead of silently treating them as healthy.
- Projection-only/orphaned skills now report missing targets when no rule covers
  the projection target.

## [0.1.2] - 2026-06-01

### Added

- Skill trash, history timeline, realtime save watch mode, and registry backup
  export/restore workflows.
- Panel support for pending review follow-ups and the split handler module
  layout used by the V1 read/write surface.
- Launch readiness metadata: changelog, repository topics, issue templates, PR
  template, and README release-note links.

### Changed

- Refreshed Rust and Panel dependencies, including `uuid`, `serde_json`,
  TypeScript, Vite, Vitest, jsdom, and coverage tooling.
- Kept release archives aligned with the bundled Panel build and current
  dependency lockfiles.

### Fixed

- Addressed post-review follow-ups across the skill lifecycle, registry
  operations, and Panel routes merged after `v0.1.1`.

## [0.1.1] - 2026-05-31

### Added

- Rollback preview and impact analysis for safer registry recovery planning.
- `loom skill verify` with documentation for the skill source threat model.
- Agent preflight dry-run planning for high-risk automation flows.
- Panel pages and APIs for projections, doctor checks, orphan cleanup, lifecycle
  actions, activity, and operations history.
- V1 registry contracts for health envelopes, command audit, snapshot audit, and
  union skill read models.

### Changed

- Panel release builds now bundle the frontend into the Rust binary.
- Release trust guidance now covers archive checksums and GitHub attestation
  verification.
- CI now uses cargo-nextest for the Rust test suite.
- Dependency refreshes for Rust, GitHub Actions, and the Panel toolchain.

### Fixed

- Hardened audit-critical registry flows, rollback failure reporting, command
  audit recording, target path canonicalization, and secret redaction in command
  events.
- Improved CLI agent ergonomics, `--version` wiring, Panel failure visibility,
  and skill lifecycle documentation.

## [0.1.0] - 2026-04-30

### Added

- Initial public release archives for Loom.

[0.3.0]: https://github.com/majiayu000/loom/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/majiayu000/loom/compare/v0.1.9...v0.2.0
[0.1.9]: https://github.com/majiayu000/loom/compare/v0.1.8...v0.1.9
[0.1.8]: https://github.com/majiayu000/loom/compare/v0.1.7...v0.1.8
[0.1.7]: https://github.com/majiayu000/loom/compare/v0.1.6...v0.1.7
[0.1.6]: https://github.com/majiayu000/loom/compare/v0.1.5...v0.1.6
[0.1.5]: https://github.com/majiayu000/loom/compare/v0.1.4...v0.1.5
[0.1.4]: https://github.com/majiayu000/loom/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/majiayu000/loom/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/majiayu000/loom/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/majiayu000/loom/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/majiayu000/loom/releases/tag/v0.1.0
