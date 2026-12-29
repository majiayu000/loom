use std::ffi::OsStr;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::{Arc, Barrier};
use std::thread;

use serde_json::Value;
mod common;

use common::{TestDir, run_loom_with_env};

fn run_loom_ok(root: &Path, args: &[&str]) -> Value {
    let (output, env) = run_loom_with_env(root, &[], args);
    assert!(
        output.status.success(),
        "loom failed: status={:?} stderr={} stdout={}",
        output.status.code(),
        String::from_utf8_lossy(&output.stderr),
        String::from_utf8_lossy(&output.stdout)
    );
    env
}

fn read_command_events(root: &Path) -> Vec<Value> {
    let raw = fs::read_to_string(root.join("state/events/commands.jsonl"))
        .expect("read command event log");
    raw.lines()
        .map(|line| serde_json::from_str(line).expect("parse command event"))
        .collect()
}

fn read_registry_operations(root: &Path) -> Vec<Value> {
    let raw = fs::read_to_string(root.join("state/registry/ops/operations.jsonl"))
        .expect("read registry operation log");
    raw.lines()
        .filter(|line| !line.trim().is_empty())
        .map(|line| serde_json::from_str(line).expect("parse registry operation"))
        .collect()
}

fn rollback_error_steps(env: &Value) -> Vec<String> {
    env["error"]["details"]["rollback_errors"]
        .as_array()
        .expect("rollback errors array")
        .iter()
        .filter_map(|error| error["step"].as_str().map(ToString::to_string))
        .collect()
}

fn run_git<I, S>(args: I) -> Output
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    Command::new("git")
        .arg("-c")
        .arg("commit.gpgsign=false")
        .arg("-c")
        .arg("tag.gpgSign=false")
        .args(args)
        .output()
        .expect("run git")
}

fn git_ok<I, S>(args: I) -> String
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    let output = run_git(args);
    assert!(
        output.status.success(),
        "git failed: status={:?} stderr={} stdout={}",
        output.status.code(),
        String::from_utf8_lossy(&output.stderr),
        String::from_utf8_lossy(&output.stdout)
    );
    String::from_utf8(output.stdout).expect("git stdout utf8")
}

fn git_ok_in(repo: &Path, args: &[&str]) -> String {
    let mut full = vec!["-C", repo.to_str().unwrap()];
    full.extend_from_slice(args);
    git_ok(full)
}

fn git_set_identity(repo: &Path, name: &str, email: &str) {
    git_ok_in(repo, &["config", "--local", "user.name", name]);
    git_ok_in(repo, &["config", "--local", "user.email", email]);
}

fn git_branch_exists(repo: &Path, branch: &str) -> bool {
    run_git([
        "-C",
        repo.to_str().unwrap(),
        "show-ref",
        "--verify",
        "--quiet",
        &format!("refs/heads/{branch}"),
    ])
    .status
    .success()
}

fn git_branch_parent_count(repo: &Path, branch: &str) -> usize {
    let parents = git_ok_in(repo, &["rev-list", "--parents", "-n", "1", branch]);
    parents.split_whitespace().count().saturating_sub(1)
}

fn git_branch_path_count(repo: &Path, branch: &str, prefix: &str) -> usize {
    git_ok_in(repo, &["ls-tree", "-r", "--name-only", branch])
        .lines()
        .filter(|line| line.starts_with(prefix))
        .count()
}

fn make_skill_source(root: &Path, name: &str) -> PathBuf {
    let skill_dir = root.join(name);
    fs::create_dir_all(&skill_dir).expect("create skill dir");
    fs::write(skill_dir.join("SKILL.md"), format!("# {}\n", name)).expect("write SKILL.md");
    skill_dir
}

fn make_skill_source_with_contents(root: &Path, name: &str, contents: &str) -> PathBuf {
    let skill_dir = root.join(name);
    fs::create_dir_all(&skill_dir).expect("create skill dir");
    fs::write(skill_dir.join("SKILL.md"), contents).expect("write SKILL.md");
    skill_dir
}

#[cfg(unix)]
fn symlink_dir(src: &Path, dst: &Path) {
    std::os::unix::fs::symlink(src, dst).expect("create symlink dir");
}

fn replace_history_branch(
    repo_target: &Path,
    branch: &str,
    files: &[(String, String)],
    message: &str,
) {
    let clone = TestDir::new(&format!("history-branch-{}", branch));
    git_ok([
        "clone",
        repo_target.to_str().unwrap(),
        clone.path().to_str().unwrap(),
    ]);
    git_set_identity(clone.path(), "loom", "loom@local");

    let remote_branch = format!("refs/heads/{branch}");
    let remote_exists = run_git([
        "-C",
        clone.path().to_str().unwrap(),
        "ls-remote",
        "--exit-code",
        "origin",
        &remote_branch,
    ])
    .status
    .success();

    if remote_exists {
        git_ok_in(
            clone.path(),
            &["checkout", "-B", branch, &format!("origin/{branch}")],
        );
    } else {
        git_ok_in(clone.path(), &["checkout", "--orphan", branch]);
    }

    clear_checkout_contents(clone.path());
    for (path, contents) in files {
        let file = clone.path().join(path);
        if let Some(parent) = file.parent() {
            fs::create_dir_all(parent).expect("create history parent");
        }
        fs::write(file, contents).expect("write history file");
    }

    git_ok_in(clone.path(), &["add", "-A"]);
    git_ok_in(clone.path(), &["commit", "-m", message]);
    git_ok_in(
        clone.path(),
        &["push", "--force", "origin", &format!("HEAD:{branch}")],
    );
}

fn clear_checkout_contents(root: &Path) {
    for entry in fs::read_dir(root).expect("read checkout dir") {
        let entry = entry.expect("read checkout entry");
        let path = entry.path();
        if entry.file_name() == ".git" {
            continue;
        }
        if entry.file_type().expect("file type").is_dir() {
            fs::remove_dir_all(path).expect("remove checkout dir");
        } else {
            fs::remove_file(path).expect("remove checkout file");
        }
    }
}

fn history_event_timestamp(index: usize) -> String {
    let minutes = index / 60;
    let seconds = index % 60;
    format!("2026-04-08T00:{minutes:02}:{seconds:02}Z")
}

fn history_event_line(scope: &str, index: usize) -> String {
    let ts = history_event_timestamp(index);
    format!(
        "{{\"event\":\"queued\",\"event_id\":\"{scope}-event-{index:03}\",\"at\":\"{ts}\",\"op\":{{\"op_id\":\"{scope}-op-{index:03}\",\"request_id\":\"{scope}-req-{index:03}\",\"command\":\"snapshot\",\"created_at\":\"{ts}\",\"details\":{{\"skill\":\"demo\",\"ordinal\":{index}}}}}}}\n"
    )
}

#[test]
fn workspace_status_records_command_audit_without_initializing_registry() {
    let root = TestDir::new("status");

    let env = run_loom_ok(root.path(), &["workspace", "status"]);

    assert_eq!(env["ok"], true);
    assert!(!root.path().join(".git").exists());
    assert!(!root.path().join("state/registry").exists());
    assert!(!root.path().join("skills").exists());
    let events = read_command_events(root.path());
    assert_eq!(events.len(), 2);
    assert_eq!(
        events[0]["cmd"],
        Value::String("workspace.status".to_string())
    );
    assert_eq!(events[0]["status"], Value::String("started".to_string()));
    assert_eq!(events[1]["status"], Value::String("succeeded".to_string()));
    assert_eq!(
        events[1]["output"]["registry"]["available"],
        Value::Bool(false)
    );
}

#[test]
fn ops_list_is_read_only_when_registry_and_git_are_absent() {
    let root = TestDir::new("ops-list-read-only-empty");

    let env = run_loom_ok(root.path(), &["ops", "list"]);

    assert_eq!(env["data"]["count"], 0);
    assert_eq!(
        env["data"]["operation_counts"],
        serde_json::json!({
            "actionable_operations": 0,
            "local_journal_events": 0,
            "unpushed_history_events": 0,
            "local_only_history_events": 0,
        })
    );
    assert!(!root.path().join("state/registry").exists());
    assert!(!root.path().join(".git").exists());
}

#[test]
fn ops_list_fails_closed_when_git_metadata_is_broken() {
    let root = TestDir::new("ops-list-broken-git");
    fs::write(root.path().join(".git"), "gitdir: missing-git-dir\n").expect("write broken .git");

    let (output, env) = run_loom_with_env(root.path(), &[], &["ops", "list"]);

    assert!(
        !output.status.success(),
        "ops list unexpectedly succeeded: {env}"
    );
    assert_eq!(env["error"]["code"], "IO_ERROR");
    assert!(
        env["error"]["message"]
            .as_str()
            .unwrap_or_default()
            .contains("git metadata exists but repository is not healthy"),
        "{env}"
    );
    assert!(!root.path().join("state/registry").exists());
}

#[test]
fn workspace_status_surfaces_unavailable_command_audit_path_warning() {
    let root = TestDir::new("status-audit-warning");
    let events_dir = root.path().join("state/events");
    if let Some(parent) = events_dir.parent() {
        fs::create_dir_all(parent).expect("create state dir");
    }
    fs::write(&events_dir, "not a directory\n").expect("block command event dir");

    let (output, env) = run_loom_with_env(root.path(), &[], &["workspace", "status"]);

    assert!(
        output.status.success(),
        "status should stay usable when audit preflight cannot write"
    );
    assert_eq!(env["ok"], Value::Bool(true));
    assert!(
        env["meta"]["warnings"]
            .as_array()
            .expect("warnings array")
            .iter()
            .filter_map(serde_json::Value::as_str)
            .any(|warning| warning.contains("failed to prepare command event log")),
        "expected command audit warning: {}",
        env
    );
    assert!(!root.path().join("state/registry").exists());
}

#[test]
fn failed_command_emits_durable_command_event() {
    let root = TestDir::new("failed-command-event");

    let (output, env) = run_loom_with_env(
        root.path(),
        &[],
        &["skill", "commit", "demo", "--from-projection"],
    );

    assert!(!output.status.success(), "commit unexpectedly succeeded");
    assert_eq!(env["ok"], Value::Bool(false));

    let events = read_command_events(root.path());
    assert_eq!(events.len(), 2);
    assert_eq!(events[0]["cmd"], Value::String("skill.commit".to_string()));
    assert_eq!(events[0]["status"], Value::String("started".to_string()));
    assert!(events[0]["input"]["request_id"].as_str().is_some());
    assert_eq!(events[1]["status"], Value::String("failed".to_string()));
    assert_eq!(events[1]["exit_code"], Value::from(2));
    assert_eq!(
        events[1]["error"]["code"],
        Value::String("ARG_INVALID".to_string())
    );
    assert!(
        events[0]["input"]["command"]["Skill"]["command"]["Commit"].is_object(),
        "command input should preserve structured commit args"
    );
}

#[test]
fn workspace_status_reports_terminal_command_audit_warning() {
    let root = TestDir::new("finish-append-failure");

    let (output, env) = run_loom_with_env(
        root.path(),
        &[("LOOM_FAULT_INJECT", "command_event_append_finished")],
        &["workspace", "status"],
    );

    assert!(output.status.success(), "status should still succeed");
    assert_eq!(env["ok"], Value::Bool(true));
    assert!(
        env["meta"]["warnings"]
            .as_array()
            .expect("warnings array")
            .iter()
            .filter_map(serde_json::Value::as_str)
            .any(|warning| warning.contains("failed to append command event")),
        "expected command audit warning: {}",
        env
    );
    let events = read_command_events(root.path());
    assert_eq!(events.len(), 1);
    assert_eq!(
        events[0]["cmd"],
        Value::String("workspace.status".to_string())
    );
    assert_eq!(events[0]["status"], Value::String("started".to_string()));
}

#[test]
fn read_list_command_emits_durable_command_event_on_failure() {
    let root = TestDir::new("read-list-command-event");

    let (output, env) = run_loom_with_env(root.path(), &[], &["target", "list"]);

    assert!(
        !output.status.success(),
        "target list unexpectedly succeeded"
    );
    assert_eq!(env["ok"], Value::Bool(false));
    let events = read_command_events(root.path());
    assert_eq!(events.len(), 2);
    assert_eq!(events[0]["cmd"], Value::String("target.list".to_string()));
    assert_eq!(events[0]["status"], Value::String("started".to_string()));
    assert_eq!(events[1]["status"], Value::String("failed".to_string()));
    assert_eq!(
        events[1]["error"]["code"],
        Value::String("STATE_NOT_INITIALIZED".to_string())
    );
}

#[test]
fn audit_required_finish_append_failure_records_failure_and_returns_error() {
    let root = TestDir::new("finish-append-required-failure");
    let remote = root.path().join("remote.git");

    let (output, env) = run_loom_with_env(
        root.path(),
        &[("LOOM_FAULT_INJECT", "command_event_append_finished")],
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );

    assert!(
        !output.status.success(),
        "audit-required command should fail when terminal audit append fails"
    );
    assert_eq!(env["ok"], Value::Bool(false));
    assert_eq!(
        env["error"]["code"],
        Value::String("AUDIT_ERROR".to_string())
    );
    assert_eq!(
        env["error"]["details"]["audit_stage"],
        Value::String("finish".to_string())
    );

    let events = read_command_events(root.path());
    assert_eq!(events.len(), 2);
    assert_eq!(
        events[0]["cmd"],
        Value::String("workspace.remote".to_string())
    );
    assert_eq!(events[0]["status"], Value::String("started".to_string()));
    assert_eq!(events[1]["status"], Value::String("failed".to_string()));
    assert_eq!(
        events[1]["error"]["code"],
        Value::String("AUDIT_ERROR".to_string())
    );
}

#[test]
fn remote_set_initializes_repo_and_local_identity() {
    let root = TestDir::new("remote-set");
    let remote = root.path().join("remote.git");

    let env = run_loom_ok(
        root.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );

    assert_eq!(env["ok"], true);
    assert!(root.path().join(".git").exists());
    assert_eq!(
        git_ok([
            "-C",
            root.path().to_str().unwrap(),
            "config",
            "--local",
            "user.name"
        ])
        .trim(),
        "loom"
    );
    assert_eq!(
        git_ok([
            "-C",
            root.path().to_str().unwrap(),
            "config",
            "--local",
            "user.email"
        ])
        .trim(),
        "loom@local"
    );
}

#[test]
fn command_audit_redacts_sensitive_input_values() {
    let root = TestDir::new("audit-redaction");
    let remote = "https://user:pass@example.com/org/repo.git?access_token=ghp_secretvalue&ref=main#ghp_fragment";

    let env = run_loom_ok(root.path(), &["workspace", "remote", "set", remote]);

    assert_eq!(env["ok"], true);
    let raw = fs::read_to_string(root.path().join("state/events/commands.jsonl"))
        .expect("read command event log");
    assert!(!raw.contains("user:pass"));
    assert!(!raw.contains("ghp_secretvalue"));
    assert!(!raw.contains("ghp_fragment"));
    assert!(raw.contains("<redacted>"));
    assert!(raw.contains("ref=main"));
}

#[test]
fn command_audit_redacts_embedded_sensitive_message_values() {
    let root = TestDir::new("audit-redaction-embedded-message");

    let (output, env) = run_loom_with_env(
        root.path(),
        &[],
        &[
            "skill",
            "commit",
            "--from-projection",
            "--message",
            "prefix sk-reviewtoken and ghp_reviewtoken",
            "demo",
        ],
    );

    assert!(!output.status.success(), "commit unexpectedly succeeded");
    assert_eq!(env["ok"], false);
    let raw = fs::read_to_string(root.path().join("state/events/commands.jsonl"))
        .expect("read command event log");
    assert!(!raw.contains("sk-reviewtoken"));
    assert!(!raw.contains("ghp_reviewtoken"));
    assert!(raw.contains("prefix <redacted> and <redacted>"));
}

#[test]
fn target_add_pushes_registry_state_to_remote() {
    let root = TestDir::new("target-add-state-push");
    let remote_root = TestDir::new("target-add-state-push-remote");
    let remote = remote_root.path().join("origin.git");
    let target = root.path().join("live/claude");

    git_ok(["init", "--bare", remote.to_str().unwrap()]);
    run_loom_ok(
        root.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );
    let env = run_loom_ok(
        root.path(),
        &[
            "target",
            "add",
            "--agent",
            "claude",
            "--path",
            target.to_str().unwrap(),
            "--ownership",
            "managed",
        ],
    );

    assert_eq!(env["meta"]["sync_state"].as_str().unwrap(), "SYNCED");
    let targets = git_ok([
        "--git-dir",
        remote.to_str().unwrap(),
        "show",
        "main:state/registry/targets.json",
    ]);
    assert!(targets.contains("target_claude_claude"));
    assert!(targets.contains(target.to_str().unwrap()));
}

#[test]
fn ops_list_fails_closed_on_malformed_registry_operations() {
    let root = TestDir::new("ops-list");
    run_loom_ok(root.path(), &["workspace", "init"]);
    fs::write(
        root.path().join("state/registry/ops/operations.jsonl"),
        "not-json\n",
    )
    .expect("write malformed registry operations");

    let (output, env) = run_loom_with_env(root.path(), &[], &["ops", "list"]);
    assert!(!output.status.success(), "malformed operations must fail");
    assert_eq!(env["error"]["code"], "IO_ERROR");
}

#[test]
fn queued_ops_replay_after_remote_repair() {
    let root = TestDir::new("replay");
    let source = make_skill_source(root.path(), "source-demo");
    let bad_remote = root.path().join("missing-remote.git");

    run_loom_ok(
        root.path(),
        &["workspace", "remote", "set", bad_remote.to_str().unwrap()],
    );

    let add_env = run_loom_ok(
        root.path(),
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );
    assert_eq!(
        add_env["meta"]["sync_state"].as_str().unwrap(),
        "PENDING_PUSH"
    );

    let pending_before = run_loom_ok(root.path(), &["ops", "list"]);
    assert_eq!(pending_before["data"]["count"], 1);

    let remote_root = TestDir::new("replay-remote");
    let remote = remote_root.path().join("origin.git");
    git_ok(["init", "--bare", remote.to_str().unwrap()]);

    run_loom_ok(
        root.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );
    let replay = run_loom_ok(root.path(), &["sync", "push"]);
    assert_eq!(replay["data"]["result"], "pushed");

    let pending_after = run_loom_ok(root.path(), &["ops", "list"]);
    assert_eq!(pending_after["data"]["count"], 0);
    assert!(
        !git_ok(["--git-dir", remote.to_str().unwrap(), "rev-parse", "main"])
            .trim()
            .is_empty()
    );
}

#[test]
fn snapshot_pushes_annotated_tag_to_remote() {
    let root = TestDir::new("snapshot");
    let remote_root = TestDir::new("snapshot-remote");
    let remote = remote_root.path().join("origin.git");
    let source = make_skill_source(root.path(), "source-snapshot");

    git_ok(["init", "--bare", remote.to_str().unwrap()]);
    run_loom_ok(
        root.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );
    run_loom_ok(
        root.path(),
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );

    let snapshot = run_loom_ok(root.path(), &["skill", "release", "demo", "--anchor"]);
    let tag = snapshot["data"]["tag"].as_str().unwrap();

    let refs = git_ok([
        "--git-dir",
        remote.to_str().unwrap(),
        "for-each-ref",
        "refs/tags",
        "--format=%(objecttype) %(refname:strip=2)",
    ]);
    assert!(refs.lines().any(|line| line == format!("tag {}", tag)));
    assert!(
        run_git([
            "--git-dir",
            remote.to_str().unwrap(),
            "show-ref",
            "--verify",
            "--quiet",
            "refs/heads/loom-history",
        ])
        .status
        .success(),
        "snapshot should push lifecycle audit to loom-history"
    );
    let history_files = git_ok([
        "--git-dir",
        remote.to_str().unwrap(),
        "ls-tree",
        "-r",
        "--name-only",
        "loom-history",
    ]);
    let segment_path = history_files
        .lines()
        .find(|line| line.starts_with("registry_ops_history/"))
        .expect("snapshot audit segment");
    let segment_raw = git_ok([
        "--git-dir",
        remote.to_str().unwrap(),
        "show",
        &format!("loom-history:{segment_path}"),
    ]);
    assert!(segment_raw.contains("\"event\":\"audited\""));
    assert!(segment_raw.contains("\"command\":\"skill.release\""));

    let pending = run_loom_ok(root.path(), &["ops", "list"]);
    assert_eq!(pending["data"]["count"], 0);
}

#[test]
fn sync_push_marks_registry_operations_acked() {
    let root = TestDir::new("sync-push-registry-ack");
    let remote_root = TestDir::new("sync-push-registry-ack-remote");
    let remote = remote_root.path().join("origin.git");
    let source = make_skill_source(root.path(), "source-registry-ack");

    git_ok(["init", "--bare", remote.to_str().unwrap()]);
    run_loom_ok(
        root.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );
    run_loom_ok(
        root.path(),
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );

    let ops = read_registry_operations(root.path());
    assert!(
        ops.iter().any(|op| op["ack"] == Value::Bool(true)),
        "sync push should ack registry operations: {ops:?}"
    );
    let pending = run_loom_ok(root.path(), &["ops", "list"]);
    assert_eq!(pending["data"]["count"], 0);
}

#[test]
fn local_only_ops_report_separates_journal_and_history_facts_from_actionable_work() {
    let root = TestDir::new("ops-counts-local-only");
    let source = make_skill_source(root.path(), "source-ops-counts-local-only");

    run_loom_ok(
        root.path(),
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );
    let history = (0..400)
        .map(|index| history_event_line("local-only", index))
        .collect::<String>();
    replace_history_branch(
        root.path(),
        "loom-history",
        &[("registry_ops_history/local.jsonl".to_string(), history)],
        "seed local-only history",
    );

    let ops = run_loom_ok(root.path(), &["ops", "list"]);
    assert_eq!(ops["data"]["count"], 0, "{ops}");
    assert_eq!(ops["data"]["ops"], serde_json::json!([]), "{ops}");
    assert_eq!(
        ops["data"]["operation_counts"],
        serde_json::json!({
            "actionable_operations": 0,
            "local_journal_events": 1,
            "unpushed_history_events": 0,
            "local_only_history_events": 400,
        }),
        "{ops}"
    );
    assert_eq!(ops["data"]["journal_events"], 1, "{ops}");
    assert_eq!(ops["data"]["history_events"], 400, "{ops}");

    let status = run_loom_ok(root.path(), &["workspace", "status"]);
    assert_eq!(status["data"]["operation_backlog"], 0, "{status}");
    assert_eq!(
        status["data"]["remote"]["operation_counts"], ops["data"]["operation_counts"],
        "{status}"
    );

    let remote_root = TestDir::new("ops-counts-local-only-remote");
    let remote = remote_root.path().join("origin.git");
    git_ok(["init", "--bare", remote.to_str().unwrap()]);
    git_ok_in(
        root.path(),
        &["remote", "add", "origin", remote.to_str().unwrap()],
    );

    let configured = run_loom_ok(root.path(), &["ops", "list"]);
    assert_eq!(
        configured["data"]["operation_counts"],
        serde_json::json!({
            "actionable_operations": 1,
            "local_journal_events": 0,
            "unpushed_history_events": 400,
            "local_only_history_events": 0,
        }),
        "{configured}"
    );
}

#[test]
fn configured_remote_history_count_uses_event_id_set_difference() {
    let root = TestDir::new("ops-counts-history-difference");
    let remote_root = TestDir::new("ops-counts-history-difference-remote");
    let remote = remote_root.path().join("origin.git");
    let source = make_skill_source(root.path(), "source-ops-counts-history-difference");

    run_loom_ok(
        root.path(),
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );
    git_ok(["init", "--bare", remote.to_str().unwrap()]);
    run_loom_ok(
        root.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );

    replace_history_branch(
        &remote,
        "loom-history",
        &[
            (
                "registry_ops_history/shared.jsonl".to_string(),
                history_event_line("shared", 1),
            ),
            (
                "registry_ops_history/remote.jsonl".to_string(),
                history_event_line("remote", 2),
            ),
        ],
        "seed remote history",
    );
    replace_history_branch(
        root.path(),
        "loom-history",
        &[
            (
                "registry_ops_archive/shared.jsonl".to_string(),
                history_event_line("shared", 1),
            ),
            (
                "registry_ops_history/shared-duplicate.jsonl".to_string(),
                history_event_line("shared", 1),
            ),
            (
                "registry_ops_history/local.jsonl".to_string(),
                history_event_line("local", 3),
            ),
        ],
        "seed local history",
    );
    git_ok_in(root.path(), &["fetch", "origin", "loom-history"]);

    let ops = run_loom_ok(root.path(), &["ops", "list"]);
    assert_eq!(
        ops["data"]["operation_counts"],
        serde_json::json!({
            "actionable_operations": 1,
            "local_journal_events": 0,
            "unpushed_history_events": 1,
            "local_only_history_events": 0,
        }),
        "{ops}"
    );
    assert_eq!(ops["data"]["journal_events"], 1, "{ops}");
    assert_eq!(ops["data"]["history_events"], 1, "{ops}");
}

#[test]
fn ops_list_fails_closed_on_malformed_history_event() {
    let root = TestDir::new("ops-counts-malformed-history");
    let source = make_skill_source(root.path(), "source-ops-counts-malformed-history");
    run_loom_ok(
        root.path(),
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );
    replace_history_branch(
        root.path(),
        "loom-history",
        &[(
            "registry_ops_history/malformed.jsonl".to_string(),
            "not-json\n".to_string(),
        )],
        "seed malformed history",
    );

    let (output, env) = run_loom_with_env(root.path(), &[], &["ops", "list"]);
    assert!(
        !output.status.success(),
        "ops list unexpectedly succeeded: {env}"
    );
    assert_eq!(env["ok"], false);
    assert_eq!(env["error"]["code"], "IO_ERROR");
    assert!(
        env["error"]["message"]
            .as_str()
            .unwrap_or_default()
            .contains("line is neither a journal event nor a legacy operation row"),
        "{env}"
    );
}

#[test]
fn ops_list_fails_closed_on_broken_history_ref() {
    let root = TestDir::new("ops-counts-broken-history-ref");
    let source = make_skill_source(root.path(), "source-ops-counts-broken-history-ref");
    run_loom_ok(
        root.path(),
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );
    fs::write(
        root.path().join(".git/refs/heads/loom-history"),
        "not-an-object-id\n",
    )
    .expect("break history ref");

    let (output, env) = run_loom_with_env(root.path(), &[], &["ops", "list"]);
    assert!(
        !output.status.success(),
        "ops list unexpectedly succeeded: {env}"
    );
    assert_eq!(env["error"]["code"], "IO_ERROR");
    assert!(
        env["error"]["message"]
            .as_str()
            .unwrap_or_default()
            .contains("git ref lookup refs/heads/loom-history failed"),
        "{env}"
    );
}

#[test]
fn ops_purge_marks_registry_operations_purged() {
    let root = TestDir::new("ops-purge-registry");
    let source = make_skill_source(root.path(), "source-registry-purge");

    run_loom_ok(
        root.path(),
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );

    let before = read_registry_operations(root.path());
    assert!(
        before.iter().any(|op| op["ack"] == Value::Bool(false)),
        "setup should leave an unacked registry operation: {before:?}"
    );

    let purge = run_loom_ok(root.path(), &["ops", "purge"]);
    assert!(purge["data"]["purged"].as_u64().unwrap() >= 1);
    let after = read_registry_operations(root.path());
    assert!(
        after
            .iter()
            .any(|op| op["ack"] == Value::Bool(true) && op["status"] == "purged"),
        "ops purge should mark registry operations purged: {after:?}"
    );
}

#[test]
fn sync_pull_fast_forwards_from_remote() {
    let root = TestDir::new("pull-ok");
    let remote_root = TestDir::new("pull-ok-remote");
    let peer_root = TestDir::new("pull-ok-peer");
    let remote = remote_root.path().join("origin.git");
    let source =
        make_skill_source_with_contents(root.path(), "source-pull", "# demo\nvalue=base\n");

    git_ok(["init", "--bare", remote.to_str().unwrap()]);
    run_loom_ok(
        root.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );
    run_loom_ok(
        root.path(),
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );

    git_ok([
        "clone",
        "--branch",
        "main",
        remote.to_str().unwrap(),
        peer_root.path().to_str().unwrap(),
    ]);
    git_set_identity(peer_root.path(), "peer", "peer@example.com");
    fs::write(
        peer_root.path().join("skills/demo/SKILL.md"),
        "# demo\nvalue=remote\n",
    )
    .expect("write peer skill");
    git_ok_in(peer_root.path(), &["add", "--", "skills/demo/SKILL.md"]);
    git_ok_in(peer_root.path(), &["commit", "-m", "remote update"]);
    git_ok_in(peer_root.path(), &["push", "origin", "HEAD:main"]);

    let env = run_loom_ok(root.path(), &["sync", "pull"]);
    assert_eq!(env["data"]["result"], "pulled");
    assert_eq!(env["data"]["replay"], "no_operations");
    assert_eq!(
        fs::read_to_string(root.path().join("skills/demo/SKILL.md")).expect("read pulled file"),
        "# demo\nvalue=remote\n"
    );
}

#[test]
fn sync_pull_conflict_aborts_rebase_state() {
    let root = TestDir::new("pull-conflict");
    let remote_root = TestDir::new("pull-conflict-remote");
    let peer_root = TestDir::new("pull-conflict-peer");
    let remote = remote_root.path().join("origin.git");
    let source =
        make_skill_source_with_contents(root.path(), "source-conflict", "# demo\nvalue=base\n");

    git_ok(["init", "--bare", remote.to_str().unwrap()]);
    run_loom_ok(
        root.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );
    run_loom_ok(
        root.path(),
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );

    git_ok([
        "clone",
        "--branch",
        "main",
        remote.to_str().unwrap(),
        peer_root.path().to_str().unwrap(),
    ]);
    git_set_identity(peer_root.path(), "peer", "peer@example.com");
    fs::write(
        peer_root.path().join("skills/demo/SKILL.md"),
        "# demo\nvalue=remote\n",
    )
    .expect("write peer conflict");
    git_ok_in(peer_root.path(), &["add", "--", "skills/demo/SKILL.md"]);
    git_ok_in(peer_root.path(), &["commit", "-m", "remote conflict"]);
    git_ok_in(peer_root.path(), &["push", "origin", "HEAD:main"]);

    fs::write(
        root.path().join("skills/demo/SKILL.md"),
        "# demo\nvalue=local\n",
    )
    .expect("write local conflict");
    git_ok_in(root.path(), &["add", "--", "skills/demo/SKILL.md"]);
    git_ok_in(root.path(), &["commit", "-m", "local conflict"]);

    let (output, env) = run_loom_with_env(root.path(), &[], &["sync", "pull"]);
    assert!(!output.status.success(), "expected sync pull to fail");
    assert_eq!(env["error"]["code"], "REPLAY_CONFLICT");
    assert!(!root.path().join(".git/rebase-merge").exists());
    assert!(!root.path().join(".git/rebase-apply").exists());
}

#[test]
fn stale_skill_lock_is_reaped_automatically() {
    let root = TestDir::new("stale-lock");
    let source = make_skill_source(root.path(), "source-stale");

    run_loom_ok(
        root.path(),
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );

    let lock_path = root.path().join("state/locks/skill-demo.lock");
    fs::create_dir_all(lock_path.parent().unwrap()).expect("create lock dir");
    fs::write(
        &lock_path,
        "{\"pid\":1,\"created_at\":\"2000-01-01T00:00:00Z\"}\n",
    )
    .expect("write stale lock");

    let env = run_loom_ok(root.path(), &["skill", "release", "demo", "--anchor"]);
    assert_eq!(env["ok"], true);
    assert!(!lock_path.exists());
}

#[test]
fn ops_compaction_mirrors_history_into_local_git_branch() {
    let root = TestDir::new("history-local");
    let remote_root = TestDir::new("history-local-remote");
    let remote = remote_root.path().join("origin.git");
    let source = make_skill_source(root.path(), "source-history-local");

    git_ok(["init", "--bare", remote.to_str().unwrap()]);
    run_loom_ok(
        root.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );
    run_loom_ok(
        root.path(),
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );
    run_loom_ok(root.path(), &["ops", "list"]);
    git_ok_in(root.path(), &["remote", "remove", "origin"]);

    for _ in 0..16 {
        run_loom_ok(root.path(), &["skill", "release", "demo", "--anchor"]);
    }

    assert!(git_branch_exists(root.path(), "loom-history"));
    let files = git_ok_in(
        root.path(),
        &["ls-tree", "-r", "--name-only", "loom-history"],
    );
    assert!(
        files
            .lines()
            .any(|line| line == "registry_ops_snapshot.json")
    );
    let segment_paths = files
        .lines()
        .filter(|line| line.starts_with("registry_ops_history/"))
        .collect::<Vec<_>>();
    assert!(
        !segment_paths.is_empty(),
        "history segment in loom-history branch"
    );
    let snapshot_raw = git_ok_in(
        root.path(),
        &["show", "loom-history:registry_ops_snapshot.json"],
    );
    let snapshot: Value = serde_json::from_str(&snapshot_raw).expect("parse history snapshot");
    assert!(snapshot["history_events"].as_u64().unwrap() >= 16);
    let history_event_count = files
        .lines()
        .filter(|line| {
            line.starts_with("registry_ops_history/") || line.starts_with("registry_ops_archive/")
        })
        .map(|history_path| {
            git_ok_in(
                root.path(),
                &["show", &format!("loom-history:{history_path}")],
            )
            .lines()
            .count()
        })
        .sum::<usize>();
    assert!(history_event_count >= 16);
}

#[test]
fn sync_push_propagates_history_branch_to_remote() {
    let root = TestDir::new("history-push");
    let remote_root = TestDir::new("history-push-remote");
    let remote = remote_root.path().join("origin.git");
    let source = make_skill_source(root.path(), "source-history-push");

    git_ok(["init", "--bare", remote.to_str().unwrap()]);
    run_loom_ok(
        root.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );
    run_loom_ok(
        root.path(),
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );
    git_ok_in(root.path(), &["remote", "remove", "origin"]);

    for _ in 0..16 {
        run_loom_ok(root.path(), &["skill", "release", "demo", "--anchor"]);
    }

    run_loom_ok(
        root.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );
    let push = run_loom_ok(root.path(), &["sync", "push"]);
    assert_eq!(push["data"]["result"], "pushed");
    assert!(
        run_git([
            "--git-dir",
            remote.to_str().unwrap(),
            "show-ref",
            "--verify",
            "--quiet",
            "refs/heads/loom-history",
        ])
        .status
        .success()
    );
    let files = git_ok([
        "--git-dir",
        remote.to_str().unwrap(),
        "ls-tree",
        "-r",
        "--name-only",
        "loom-history",
    ]);
    assert!(
        files
            .lines()
            .any(|line| line == "registry_ops_snapshot.json")
    );
    assert!(
        files
            .lines()
            .any(|line| line.starts_with("registry_ops_history/"))
    );

    let pending = run_loom_ok(root.path(), &["ops", "list"]);
    assert_eq!(pending["data"]["count"], 0);
}

#[test]
fn sync_pull_creates_local_history_branch_from_remote() {
    let producer = TestDir::new("history-pull-producer");
    let consumer = TestDir::new("history-pull-consumer");
    let remote_root = TestDir::new("history-pull-remote");
    let remote = remote_root.path().join("origin.git");
    let source = make_skill_source(producer.path(), "source-history-pull");

    git_ok(["init", "--bare", remote.to_str().unwrap()]);
    run_loom_ok(
        producer.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );
    run_loom_ok(
        producer.path(),
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );
    git_ok_in(producer.path(), &["remote", "remove", "origin"]);

    for _ in 0..16 {
        run_loom_ok(producer.path(), &["skill", "release", "demo", "--anchor"]);
    }

    run_loom_ok(
        producer.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );
    run_loom_ok(producer.path(), &["sync", "push"]);

    git_ok([
        "clone",
        "--branch",
        "main",
        remote.to_str().unwrap(),
        consumer.path().to_str().unwrap(),
    ]);

    assert!(!git_branch_exists(consumer.path(), "loom-history"));
    let pull = run_loom_ok(consumer.path(), &["sync", "pull"]);
    assert_eq!(pull["data"]["result"], "pulled");
    assert!(
        pull["meta"]["warnings"]
            .as_array()
            .unwrap()
            .iter()
            .any(|warning| warning
                .as_str()
                .unwrap_or_default()
                .contains("created local loom-history"))
    );
    assert!(git_branch_exists(consumer.path(), "loom-history"));
    let files = git_ok_in(
        consumer.path(),
        &["ls-tree", "-r", "--name-only", "loom-history"],
    );
    assert!(
        files
            .lines()
            .any(|line| line == "registry_ops_snapshot.json")
    );
    assert!(
        files
            .lines()
            .any(|line| line.starts_with("registry_ops_history/"))
    );
}

#[test]
fn sync_push_reconciles_divergent_history_branch_before_push() {
    let producer = TestDir::new("history-reconcile-push-producer");
    let consumer = TestDir::new("history-reconcile-push-consumer");
    let remote_root = TestDir::new("history-reconcile-push-remote");
    let remote = remote_root.path().join("origin.git");
    let source = make_skill_source(producer.path(), "source-history-reconcile-push");

    git_ok(["init", "--bare", remote.to_str().unwrap()]);
    run_loom_ok(
        producer.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );
    run_loom_ok(
        producer.path(),
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );
    git_ok([
        "clone",
        "--branch",
        "main",
        remote.to_str().unwrap(),
        consumer.path().to_str().unwrap(),
    ]);

    git_ok_in(producer.path(), &["remote", "remove", "origin"]);
    for _ in 0..16 {
        run_loom_ok(producer.path(), &["skill", "release", "demo", "--anchor"]);
    }
    run_loom_ok(
        producer.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );
    run_loom_ok(producer.path(), &["sync", "push"]);

    run_loom_ok(consumer.path(), &["sync", "pull"]);

    git_ok_in(consumer.path(), &["remote", "remove", "origin"]);
    for _ in 0..16 {
        run_loom_ok(consumer.path(), &["skill", "release", "demo", "--anchor"]);
    }

    git_ok_in(producer.path(), &["remote", "remove", "origin"]);
    for _ in 0..16 {
        run_loom_ok(producer.path(), &["skill", "release", "demo", "--anchor"]);
    }
    run_loom_ok(
        producer.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );
    run_loom_ok(producer.path(), &["sync", "push"]);

    run_loom_ok(
        consumer.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );
    let push = run_loom_ok(consumer.path(), &["sync", "push"]);
    assert_eq!(push["data"]["result"], "pushed");

    let pending = run_loom_ok(consumer.path(), &["ops", "list"]);
    assert_eq!(pending["data"]["count"], 0);

    let parents = git_ok([
        "--git-dir",
        remote.to_str().unwrap(),
        "rev-list",
        "--parents",
        "-n",
        "1",
        "loom-history",
    ]);
    assert!(parents.split_whitespace().count() >= 3);

    let files = git_ok([
        "--git-dir",
        remote.to_str().unwrap(),
        "ls-tree",
        "-r",
        "--name-only",
        "loom-history",
    ]);
    assert!(
        files
            .lines()
            .filter(|line| line.starts_with("registry_ops_history/"))
            .count()
            >= 3
    );

    let snapshot_raw = git_ok([
        "--git-dir",
        remote.to_str().unwrap(),
        "show",
        "loom-history:registry_ops_snapshot.json",
    ]);
    let snapshot: Value = serde_json::from_str(&snapshot_raw).expect("parse reconciled snapshot");
    assert!(snapshot["history_events"].as_u64().unwrap() >= 48);
}

#[test]
fn sync_pull_reconciles_divergent_history_branch_without_operation_backlog() {
    let producer = TestDir::new("history-reconcile-pull-producer");
    let consumer = TestDir::new("history-reconcile-pull-consumer");
    let remote_root = TestDir::new("history-reconcile-pull-remote");
    let remote = remote_root.path().join("origin.git");
    let source = make_skill_source(producer.path(), "source-history-reconcile-pull");

    git_ok(["init", "--bare", remote.to_str().unwrap()]);
    run_loom_ok(
        producer.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );
    run_loom_ok(
        producer.path(),
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );
    git_ok([
        "clone",
        "--branch",
        "main",
        remote.to_str().unwrap(),
        consumer.path().to_str().unwrap(),
    ]);

    git_ok_in(producer.path(), &["remote", "remove", "origin"]);
    for _ in 0..16 {
        run_loom_ok(producer.path(), &["skill", "release", "demo", "--anchor"]);
    }
    run_loom_ok(
        producer.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );
    run_loom_ok(producer.path(), &["sync", "push"]);

    run_loom_ok(consumer.path(), &["sync", "pull"]);

    git_ok_in(consumer.path(), &["remote", "remove", "origin"]);
    for _ in 0..16 {
        run_loom_ok(consumer.path(), &["skill", "release", "demo", "--anchor"]);
    }
    run_loom_ok(consumer.path(), &["ops", "purge"]);
    let pending_before = run_loom_ok(consumer.path(), &["ops", "list"]);
    assert_eq!(pending_before["data"]["count"], 0);

    git_ok_in(producer.path(), &["remote", "remove", "origin"]);
    for _ in 0..16 {
        run_loom_ok(producer.path(), &["skill", "release", "demo", "--anchor"]);
    }
    run_loom_ok(
        producer.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );
    run_loom_ok(producer.path(), &["sync", "push"]);

    run_loom_ok(
        consumer.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );
    let pull = run_loom_ok(consumer.path(), &["sync", "pull"]);
    assert_eq!(pull["data"]["result"], "pulled");
    assert_eq!(pull["data"]["replay"], "no_operations");
    assert!(
        pull["meta"]["warnings"]
            .as_array()
            .unwrap()
            .iter()
            .any(|warning| warning
                .as_str()
                .unwrap_or_default()
                .contains("reconciled divergent loom-history branches"))
    );

    assert!(git_branch_parent_count(consumer.path(), "loom-history") >= 2);
    let files = git_ok_in(
        consumer.path(),
        &["ls-tree", "-r", "--name-only", "loom-history"],
    );
    assert!(
        files
            .lines()
            .filter(|line| line.starts_with("registry_ops_history/"))
            .count()
            >= 4
    );
    let snapshot_raw = git_ok_in(
        consumer.path(),
        &["show", "loom-history:registry_ops_snapshot.json"],
    );
    let snapshot: Value = serde_json::from_str(&snapshot_raw).expect("parse pulled snapshot");
    assert!(snapshot["history_events"].as_u64().unwrap() >= 48);
}

#[test]
fn concurrent_snapshots_keep_pending_journal_consistent() {
    let root = TestDir::new("concurrent-snapshot");
    let source = make_skill_source(root.path(), "source-concurrent");

    run_loom_ok(
        root.path(),
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );
    run_loom_ok(root.path(), &["ops", "purge"]);

    let workers = 8usize;
    let barrier = Arc::new(Barrier::new(workers));
    let root_path = Arc::new(root.path().to_path_buf());

    let handles = (0..workers)
        .map(|_| {
            let barrier = Arc::clone(&barrier);
            let root_path = Arc::clone(&root_path);
            thread::spawn(move || {
                barrier.wait();
                let (output, env) =
                    run_loom_with_env(&root_path, &[], &["skill", "release", "demo", "--anchor"]);
                (
                    output.status.code().unwrap_or(-1),
                    env["ok"].as_bool().unwrap_or(false),
                    env["error"]["code"].as_str().map(|s| s.to_string()),
                )
            })
        })
        .collect::<Vec<_>>();

    let mut success = 0usize;
    let mut lock_busy = 0usize;
    for handle in handles {
        let (code, ok, error_code) = handle.join().expect("join snapshot worker");
        if ok && code == 0 {
            success += 1;
        } else if error_code.as_deref() == Some("LOCK_BUSY") {
            lock_busy += 1;
        } else {
            panic!("unexpected concurrent snapshot result: code={code} error={error_code:?}");
        }
    }

    assert!(success >= 1);
    assert_eq!(success + lock_busy, workers);

    let pending = run_loom_ok(root.path(), &["ops", "list"]);
    assert_eq!(pending["data"]["count"], 0);
    assert_eq!(
        pending["data"]["operation_counts"]["local_journal_events"]
            .as_u64()
            .unwrap(),
        success as u64
    );
    assert_eq!(pending["meta"]["warnings"].as_array().unwrap().len(), 0);
}

#[test]
fn ops_history_repair_compacts_excess_segments_into_archives() {
    let root = TestDir::new("history-retention-segments");
    let source = make_skill_source(root.path(), "source-history-retention-segments");

    run_loom_ok(
        root.path(),
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );

    let files = (0..9)
        .map(|index| {
            (
                format!("registry_ops_history/segment-{index:02}.jsonl"),
                history_event_line("segment", index),
            )
        })
        .collect::<Vec<_>>();
    replace_history_branch(
        root.path(),
        "loom-history",
        &files,
        "seed segment-heavy loom-history",
    );

    let diagnose_before = run_loom_ok(root.path(), &["ops", "history", "diagnose"]);
    assert_eq!(diagnose_before["data"]["local_segments"], 9);
    assert_eq!(diagnose_before["data"]["local_archives"], 0);

    let repair = run_loom_ok(
        root.path(),
        &["ops", "history", "repair", "--strategy", "local"],
    );
    assert_eq!(repair["data"]["result"], "compacted");
    assert_eq!(repair["data"]["compacted_segments"], 5);
    assert_eq!(repair["data"]["local_segments"], 4);
    assert_eq!(repair["data"]["local_archives"], 1);
    assert_eq!(repair["data"]["local_snapshot"], true);

    assert_eq!(
        git_branch_path_count(root.path(), "loom-history", "registry_ops_history/"),
        4
    );
    assert_eq!(
        git_branch_path_count(root.path(), "loom-history", "registry_ops_archive/"),
        1
    );
}

#[test]
fn ops_history_repair_rolls_excess_archives_forward() {
    let root = TestDir::new("history-retention-archives");
    let source = make_skill_source(root.path(), "source-history-retention-archives");

    run_loom_ok(
        root.path(),
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );

    let files = (0..5)
        .map(|index| {
            (
                format!("registry_ops_archive/archive-{index:02}.jsonl"),
                history_event_line("archive", index),
            )
        })
        .collect::<Vec<_>>();
    replace_history_branch(
        root.path(),
        "loom-history",
        &files,
        "seed archive-heavy loom-history",
    );

    let repair = run_loom_ok(
        root.path(),
        &["ops", "history", "repair", "--strategy", "local"],
    );
    assert_eq!(repair["data"]["result"], "compacted");
    assert_eq!(repair["data"]["compacted_segments"], 0);
    assert_eq!(repair["data"]["rolled_archives"], 2);
    assert_eq!(repair["data"]["local_segments"], 0);
    assert_eq!(repair["data"]["local_archives"], 4);
    assert_eq!(
        git_branch_path_count(root.path(), "loom-history", "registry_ops_archive/"),
        4
    );
}

#[test]
fn ops_history_diagnose_and_repair_resolve_path_conflicts() {
    let root = TestDir::new("history-diagnose-repair");
    let remote_root = TestDir::new("history-diagnose-repair-remote");
    let remote = remote_root.path().join("origin.git");
    let source = make_skill_source(root.path(), "source-history-diagnose-repair");

    git_ok(["init", "--bare", remote.to_str().unwrap()]);
    run_loom_ok(
        root.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );
    run_loom_ok(
        root.path(),
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );
    run_loom_ok(root.path(), &["sync", "push"]);

    let conflict_path = "registry_ops_history/conflict.jsonl".to_string();
    replace_history_branch(
        remote.as_path(),
        "loom-history",
        &[(
            conflict_path.clone(),
            history_event_line("remote-conflict", 1),
        )],
        "seed remote conflict",
    );
    replace_history_branch(
        root.path(),
        "loom-history",
        &[(
            conflict_path.clone(),
            history_event_line("local-conflict", 2),
        )],
        "seed local conflict",
    );
    git_ok_in(root.path(), &["fetch", "origin", "loom-history"]);

    let diagnose = run_loom_ok(root.path(), &["ops", "history", "diagnose"]);
    assert_eq!(diagnose["data"]["local_branch"], true);
    assert_eq!(diagnose["data"]["remote_tracking"], true);
    assert_eq!(diagnose["data"]["conflicts"].as_array().unwrap().len(), 1);
    let conflict = &diagnose["data"]["conflicts"][0];
    assert_eq!(conflict["scope"], "segment");
    assert_eq!(conflict["path"], conflict_path);
    let local_rename_path = conflict["local_rename_path"]
        .as_str()
        .expect("local rename path")
        .to_string();

    let repair = run_loom_ok(
        root.path(),
        &["ops", "history", "repair", "--strategy", "remote"],
    );
    assert_eq!(repair["data"]["result"], "repaired");
    assert_eq!(repair["data"]["repaired_conflicts"], 1);
    assert_eq!(repair["data"]["local_snapshot"], true);
    assert!(git_branch_parent_count(root.path(), "loom-history") >= 2);

    let files = git_ok_in(
        root.path(),
        &["ls-tree", "-r", "--name-only", "loom-history"],
    );
    assert!(files.lines().any(|line| line == conflict_path));
    assert!(files.lines().any(|line| line == local_rename_path));

    let diagnose_after = run_loom_ok(root.path(), &["ops", "history", "diagnose"]);
    assert_eq!(
        diagnose_after["data"]["conflicts"]
            .as_array()
            .unwrap()
            .len(),
        0
    );
}

#[cfg(unix)]
#[test]
fn skill_add_blocks_root_symlink_source() {
    let root = TestDir::new("skill-add-root-symlink");
    let target = root.path().join("outside-target");
    fs::create_dir_all(&target).expect("create outside target");
    fs::write(target.join("SKILL.md"), "# outside\n").expect("write outside skill");

    let source = root.path().join("source-root-symlink");
    fs::create_dir_all(&source).expect("create source dir");
    symlink_dir(&target, &source.join("linked-skill"));

    let (output, env) = run_loom_with_env(
        root.path(),
        &[],
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );

    assert!(!output.status.success(), "skill add unexpectedly succeeded");
    assert_eq!(env["ok"], Value::Bool(false));
    assert!(!root.path().join("skills/demo").exists());
}

#[cfg(unix)]
#[test]
fn skill_add_blocks_nested_symlink_source() {
    let root = TestDir::new("skill-add-nested-symlink");
    let target = root.path().join("outside-nested-target");
    fs::create_dir_all(&target).expect("create outside nested target");
    fs::write(target.join("SKILL.md"), "# nested outside\n").expect("write outside nested skill");

    let source = root.path().join("source-nested-symlink");
    fs::create_dir_all(source.join("nested")).expect("create nested source dir");
    fs::write(source.join("README.md"), "ok").expect("write seed file");
    symlink_dir(&target, &source.join("nested").join("linked-skill"));

    let (output, env) = run_loom_with_env(
        root.path(),
        &[],
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );

    assert!(!output.status.success(), "skill add unexpectedly succeeded");
    assert_eq!(env["ok"], Value::Bool(false));
    assert!(!root.path().join("skills/demo").exists());
}

#[test]
fn skill_add_skips_nested_git_metadata_and_stages_regular_files() {
    let root = TestDir::new("skill-add-no-nested-git");
    let source = make_skill_source(root.path(), "source-git-skill");
    fs::write(source.join(".env.example"), "LOOM=1\n").expect("write dotfile");
    git_ok_in(&source, &["init"]);
    git_set_identity(&source, "Source Skill", "source@example.com");
    git_ok_in(&source, &["add", "SKILL.md", ".env.example"]);
    git_ok_in(&source, &["commit", "-m", "source skill"]);

    let env = run_loom_ok(
        root.path(),
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );

    assert_eq!(env["ok"], Value::Bool(true));
    assert!(
        root.path().join("skills/demo/SKILL.md").is_file(),
        "skill entrypoint should be copied"
    );
    assert!(
        root.path().join("skills/demo/.env.example").is_file(),
        "normal dotfiles should be copied"
    );
    assert!(
        !root.path().join("skills/demo/.git").exists(),
        "nested Git metadata must not be imported into registry skill"
    );

    let staged_tree = git_ok_in(root.path(), &["ls-files", "--stage", "--", "skills/demo"]);
    assert!(
        staged_tree.contains("100644") && staged_tree.contains("skills/demo/SKILL.md"),
        "skill files should be tracked as normal blobs: {staged_tree}"
    );
    assert!(
        !staged_tree.contains("160000"),
        "skill import must not stage an embedded repository gitlink: {staged_tree}"
    );

    let fresh_clone = root.path().join("fresh-clone");
    git_ok([
        "clone",
        root.path().to_str().unwrap(),
        fresh_clone.to_str().unwrap(),
    ]);
    assert!(
        fresh_clone.join("skills/demo/SKILL.md").is_file(),
        "fresh clone should contain imported skill contents"
    );
    assert!(
        !fresh_clone.join("skills/demo/.git").exists(),
        "fresh clone must not contain nested Git metadata"
    );
}

#[cfg(unix)]
#[test]
fn skill_add_rolls_back_on_copy_failure_no_partial_tree() {
    let root = TestDir::new("skill-add-copy-rollback");
    let target = root.path().join("outside-copy-target");
    fs::create_dir_all(&target).expect("create outside copy target");
    fs::write(target.join("SKILL.md"), "# outside copy\n").expect("write outside copy skill");

    let source = root.path().join("source-copy-rollback");
    fs::create_dir_all(source.join("nested")).expect("create rollback source dir");
    fs::write(source.join("ROOT.md"), "root").expect("write rollback root file");
    symlink_dir(&target, &source.join("nested").join("break-copy"));

    let (output, env) = run_loom_with_env(
        root.path(),
        &[],
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );

    assert!(!output.status.success(), "skill add unexpectedly succeeded");
    assert_eq!(env["ok"], Value::Bool(false));
    assert!(!root.path().join("skills/demo").exists());

    let tmp_add_leftovers = fs::read_dir(root.path().join("state"))
        .map(|entries| {
            entries
                .filter_map(|entry| entry.ok())
                .map(|entry| entry.file_name().to_string_lossy().to_string())
                .filter(|name| name.starts_with("tmp-add-"))
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    assert!(
        tmp_add_leftovers.is_empty(),
        "tmp-add leftovers should be cleaned up, found: {:?}",
        tmp_add_leftovers
    );
}

#[cfg(unix)]
#[test]
fn skill_add_rolls_back_on_commit_failure_and_cleans_staged_path() {
    let root = TestDir::new("skill-add-commit-rollback");
    let source = make_skill_source(root.path(), "source-commit-rollback");

    let remote = root.path().join("origin.git");
    git_ok(["init", "--bare", remote.to_str().unwrap()]);
    run_loom_ok(
        root.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );

    let hook = root.path().join(".git/hooks/pre-commit");
    fs::create_dir_all(hook.parent().unwrap()).expect("create hooks dir");
    fs::write(&hook, "#!/bin/sh\nexit 1\n").expect("write pre-commit hook");
    #[allow(clippy::permissions_set_readonly_false)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = fs::metadata(&hook).expect("hook metadata").permissions();
        perms.set_mode(0o755);
        fs::set_permissions(&hook, perms).expect("set hook executable");
    }

    let (output, env) = run_loom_with_env(
        root.path(),
        &[],
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );
    assert!(!output.status.success(), "skill add unexpectedly succeeded");
    assert_eq!(env["ok"], Value::Bool(false));
    assert!(!root.path().join("skills/demo").exists());

    let status = git_ok_in(root.path(), &["status", "--short", "--", "skills/demo"]);
    assert!(
        status.trim().is_empty(),
        "staged residue for skills/demo should be cleaned up: {status}"
    );
}

#[cfg(unix)]
#[test]
fn skill_add_reports_rollback_removal_failure_after_commit_failure() {
    let root = TestDir::new("skill-add-visible-rollback-failure");
    let source = make_skill_source(root.path(), "source-visible-rollback-failure");

    let remote = root.path().join("origin.git");
    git_ok(["init", "--bare", remote.to_str().unwrap()]);
    run_loom_ok(
        root.path(),
        &["workspace", "remote", "set", remote.to_str().unwrap()],
    );

    let hook = root.path().join(".git/hooks/pre-commit");
    fs::create_dir_all(hook.parent().unwrap()).expect("create hooks dir");
    fs::write(&hook, "#!/bin/sh\nexit 1\n").expect("write pre-commit hook");
    #[allow(clippy::permissions_set_readonly_false)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = fs::metadata(&hook).expect("hook metadata").permissions();
        perms.set_mode(0o755);
        fs::set_permissions(&hook, perms).expect("set hook executable");
    }

    let (output, env) = run_loom_with_env(
        root.path(),
        &[("LOOM_ROLLBACK_FAULT_INJECT", "remove_added_skill")],
        &["skill", "add", source.to_str().unwrap(), "--name", "demo"],
    );

    assert!(!output.status.success(), "skill add unexpectedly succeeded");
    assert_eq!(env["ok"], Value::Bool(false));
    assert_eq!(rollback_error_steps(&env), vec!["remove_added_skill"]);
    assert!(
        root.path().join("skills/demo").exists(),
        "injected rollback failure should leave evidence of the partial mutation"
    );
}

#[cfg(unix)]
#[test]
fn pre_commit_checks_staged_rust_files_with_quoted_paths() {
    let root = TestDir::new("pre-commit-quoted");
    let repo = root.path();
    git_ok_in(repo, &["init", "-q"]);
    git_ok_in(repo, &["config", "core.quotePath", "true"]);
    let run_hook = || {
        Command::new("sh")
            .current_dir(repo)
            .args(["-c", r#"cargo() { return 1; }; . "$1""#, "sh"])
            .arg(concat!(env!("CARGO_MANIFEST_DIR"), "/.githooks/pre-commit"))
            .output()
            .expect("run pre-commit hook")
    };

    fs::write(repo.join("说明.md"), "docs\n").unwrap();
    git_ok_in(repo, &["add", "--", "说明.md"]);
    assert!(run_hook().status.success());

    fs::write(repo.join("示例.rs"), "fn demo(){}\n").unwrap();
    git_ok_in(repo, &["add", "--", "示例.rs"]);
    let result = run_hook();
    assert_eq!(result.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&result.stderr).contains("cargo fmt check FAILED"));
}
