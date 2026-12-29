use super::{
    MAX_HUNK_LINES, is_safe_git_ref, is_valid_skill_name, parse_diff_git_path, parse_unified_diff,
    registry_skill_diff,
};
use crate::panel::PanelState;
use crate::state::AppContext;
use axum::{
    Json,
    extract::{Path as AxumPath, Query, State},
    http::StatusCode,
};
use serde_json::json;
use std::{fs, sync::Arc};
use uuid::Uuid;

fn make_state(root: &std::path::Path) -> PanelState {
    let ctx = AppContext::new(Some(root.to_path_buf())).expect("AppContext");
    PanelState {
        ctx: Arc::new(ctx),
        panel_origin: "http://127.0.0.1:43117".to_string(),
    }
}

fn git_ok(root: &std::path::Path, args: &[&str]) -> std::process::Output {
    let output = std::process::Command::new("git")
        .arg("-C")
        .arg(root)
        .arg("-c")
        .arg("commit.gpgsign=false")
        .arg("-c")
        .arg("tag.gpgSign=false")
        .args(args)
        .output()
        .expect("git");
    assert!(
        output.status.success(),
        "git {:?} failed: stdout={} stderr={}",
        args,
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    output
}

#[test]
fn is_valid_skill_name_accepts_dotted_names() {
    assert!(
        is_valid_skill_name("foo.bar"),
        "dotted names must be accepted"
    );
    assert!(is_valid_skill_name("foo-bar_baz.v2"));
    assert!(!is_valid_skill_name("."), ". must be rejected");
    assert!(!is_valid_skill_name(".."), ".. must be rejected");
    assert!(!is_valid_skill_name("foo/bar"), "/ must be rejected");
    assert!(!is_valid_skill_name(""), "empty must be rejected");
}

#[test]
fn parse_unified_diff_parses_simple_add() {
    let diff = "\
diff --git a/skills/foo/foo.md b/skills/foo/foo.md
index abc1234..def5678 100644
--- a/skills/foo/foo.md
+++ b/skills/foo/foo.md
@@ -1,1 +1,2 @@
 line one
+line two
";
    let files = parse_unified_diff(diff);
    assert_eq!(files.len(), 1);
    assert_eq!(files[0]["path"], json!("skills/foo/foo.md"));
    assert_eq!(files[0]["added"], json!(1));
    assert_eq!(files[0]["removed"], json!(0));
    assert_eq!(files[0]["truncated"], json!(false));
    assert_eq!(files[0]["truncated_lines"], json!(0));
    let hunks = files[0]["hunks"].as_array().unwrap();
    assert_eq!(hunks.len(), 1);
    let lines = hunks[0]["lines"].as_array().unwrap();
    assert!(lines.iter().any(|l| l.as_str() == Some("+line two")));
}

#[test]
fn parse_unified_diff_marks_truncated_when_exceeding_per_file_cap() {
    // Build a single-file diff with MAX_HUNK_LINES + 50 added lines so we
    // are sure the per-file budget is exhausted and the trailing 50 lines
    // are dropped from the JSON payload but still reflected in `added`.
    let extra: usize = 50;
    let total: usize = MAX_HUNK_LINES + extra;

    let mut diff = String::with_capacity(total * 24);
    diff.push_str("diff --git a/skills/big/big.md b/skills/big/big.md\n");
    diff.push_str("index abc1234..def5678 100644\n");
    diff.push_str("--- a/skills/big/big.md\n");
    diff.push_str("+++ b/skills/big/big.md\n");
    diff.push_str(&format!("@@ -0,0 +1,{} @@\n", total));
    for i in 0..total {
        diff.push_str(&format!("+line {}\n", i));
    }

    let files = parse_unified_diff(&diff);
    assert_eq!(files.len(), 1, "single file expected");
    assert_eq!(
        files[0]["added"],
        json!(total),
        "every `+` line must be counted, even past the retention cap"
    );
    assert_eq!(files[0]["removed"], json!(0));
    assert_eq!(
        files[0]["truncated"],
        json!(true),
        "files exceeding the per-file cap must be flagged"
    );
    assert_eq!(
        files[0]["truncated_lines"],
        json!(extra),
        "truncated_lines must equal the number of dropped + / - lines"
    );

    let kept: usize = files[0]["hunks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|h| h["lines"].as_array().unwrap().len())
        .sum();
    assert!(
        kept <= MAX_HUNK_LINES,
        "kept lines ({}) must not exceed per-file cap ({})",
        kept,
        MAX_HUNK_LINES
    );
}

#[test]
fn parse_unified_diff_marks_truncated_when_context_lines_exceed_cap() {
    let extra: usize = 25;
    let total: usize = MAX_HUNK_LINES + extra;

    let mut diff = String::with_capacity(total * 24);
    diff.push_str("diff --git a/skills/context/context.md b/skills/context/context.md\n");
    diff.push_str("index abc1234..def5678 100644\n");
    diff.push_str("--- a/skills/context/context.md\n");
    diff.push_str("+++ b/skills/context/context.md\n");
    diff.push_str(&format!("@@ -1,{0} +1,{0} @@\n", total));
    for i in 0..total {
        diff.push_str(&format!(" line {}\n", i));
    }

    let files = parse_unified_diff(&diff);
    assert_eq!(files.len(), 1, "single file expected");
    assert_eq!(files[0]["added"], json!(0));
    assert_eq!(files[0]["removed"], json!(0));
    assert_eq!(
        files[0]["truncated"],
        json!(true),
        "dropping context-only hunk lines must still be reported"
    );
    assert_eq!(
        files[0]["truncated_lines"],
        json!(extra),
        "truncated_lines must count dropped context lines"
    );

    let kept: usize = files[0]["hunks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|h| h["lines"].as_array().unwrap().len())
        .sum();
    assert_eq!(kept, MAX_HUNK_LINES);
}

#[test]
fn parse_unified_diff_truncation_spans_multiple_hunks_in_one_file() {
    // Two hunks in one file: first hunk retains lines until the budget is
    // half spent, second hunk should still respect the per-file cap and
    // surface dropped lines as `truncated_lines`.
    let per_hunk: usize = MAX_HUNK_LINES; // each hunk individually fills the budget
    let mut diff = String::new();
    diff.push_str("diff --git a/skills/multi/m.md b/skills/multi/m.md\n");
    diff.push_str("--- a/skills/multi/m.md\n");
    diff.push_str("+++ b/skills/multi/m.md\n");
    diff.push_str(&format!("@@ -0,0 +1,{} @@\n", per_hunk));
    for i in 0..per_hunk {
        diff.push_str(&format!("+a{}\n", i));
    }
    diff.push_str(&format!("@@ -100,0 +200,{} @@\n", per_hunk));
    for i in 0..per_hunk {
        diff.push_str(&format!("+b{}\n", i));
    }

    let files = parse_unified_diff(&diff);
    assert_eq!(files.len(), 1);
    assert_eq!(files[0]["added"], json!(per_hunk * 2));
    assert_eq!(files[0]["truncated"], json!(true));
    assert_eq!(files[0]["truncated_lines"], json!(per_hunk));
}

#[test]
fn parse_unified_diff_separate_files_have_independent_budgets() {
    // Two files; each fits in its own per-file budget so neither is
    // marked truncated even though combined they exceed the cap.
    let per_file: usize = 100;
    let mut diff = String::new();
    for tag in ["a", "b"] {
        diff.push_str(&format!(
            "diff --git a/skills/{0}/{0}.md b/skills/{0}/{0}.md\n",
            tag
        ));
        diff.push_str(&format!("--- a/skills/{0}/{0}.md\n", tag));
        diff.push_str(&format!("+++ b/skills/{0}/{0}.md\n", tag));
        diff.push_str(&format!("@@ -0,0 +1,{} @@\n", per_file));
        for i in 0..per_file {
            diff.push_str(&format!("+{}{}\n", tag, i));
        }
    }

    let files = parse_unified_diff(&diff);
    assert_eq!(files.len(), 2);
    for f in &files {
        assert_eq!(f["truncated"], json!(false));
        assert_eq!(f["truncated_lines"], json!(0));
        assert_eq!(f["added"], json!(per_file));
    }
}

#[test]
fn parse_unified_diff_preserves_double_plus_minus_content() {
    let diff = "\
diff --git a/skills/foo/foo.md b/skills/foo/foo.md
index abc1234..def5678 100644
--- a/skills/foo/foo.md
+++ b/skills/foo/foo.md
@@ -1,3 +1,3 @@
 context
--- old;
---deletion with no space
+++ i;
+++addition with no space
";
    let files = parse_unified_diff(diff);
    assert_eq!(files[0]["removed"], json!(2));
    assert_eq!(files[0]["added"], json!(2));
    let hunks = files[0]["hunks"].as_array().unwrap();
    let lines: Vec<&str> = hunks[0]["lines"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|l| l.as_str())
        .collect();
    assert!(
        lines.contains(&"+++ i;"),
        "addition line `++ i;` (emitted as `+++ i;`) must not be dropped"
    );
    assert!(
        lines.contains(&"+++addition with no space"),
        "addition line starting with ++ must not be dropped"
    );
    assert!(
        lines.contains(&"--- old;"),
        "deletion line `-- old;` (emitted as `--- old;`) must not be dropped"
    );
    assert!(
        lines.contains(&"---deletion with no space"),
        "deletion line starting with -- must not be dropped"
    );
}

#[test]
fn parse_unified_diff_handles_quoted_path() {
    let diff = "\
diff --git \"a/skills/foo/my file.md\" \"b/skills/foo/my file.md\"
index abc1234..def5678 100644
--- \"a/skills/foo/my file.md\"
+++ \"b/skills/foo/my file.md\"
@@ -1 +1,2 @@
 line one
+line two
";
    let files = parse_unified_diff(diff);
    assert_eq!(files.len(), 1, "quoted-path file must be parsed");
    assert_eq!(files[0]["path"], json!("skills/foo/my file.md"));
    assert_eq!(files[0]["added"], json!(1));
}

#[test]
fn parse_diff_git_path_returns_b_side_for_rename() {
    assert_eq!(
        parse_diff_git_path("diff --git a/skills/foo/old.md b/skills/foo/new.md"),
        Some("skills/foo/new.md".to_string()),
    );
}

#[test]
fn parse_unified_diff_retains_independently_quoted_rename_destination() {
    let diff = r#"diff --git a/skills/foo/old.md "b/skills/foo/\346\226\260.md"
similarity index 100%
rename from skills/foo/old.md
rename to "skills/foo/\346\226\260.md"
"#;
    let files = parse_unified_diff(diff);
    assert_eq!(files.len(), 1);
    assert_eq!(files[0]["path"], json!("skills/foo/新.md"));
}

#[test]
fn parse_diff_git_path_decodes_octal_in_quoted_path() {
    let line = r#"diff --git "a/skills/foo/\346\226\207" "b/skills/foo/\346\226\207""#;
    assert_eq!(parse_diff_git_path(line), Some("skills/foo/文".to_string()));
}

#[test]
fn git_ref_validation_accepts_tags_branches_and_head() {
    for rev in [
        "HEAD",
        "HEAD~1",
        "main",
        "feature/diff-ref",
        "release/foo/v1.0.0",
        "snapshot/foo/20260516-deadbee",
        "0123456789abcdef",
    ] {
        assert!(is_safe_git_ref(rev), "{rev} should be accepted");
    }
}

#[test]
fn git_ref_validation_rejects_option_like_ranges_and_pathspecs() {
    for rev in [
        "",
        "--help",
        "main..other",
        "main.",
        ".feature",
        "main other",
        "main:skills/foo",
        "feature/*",
        "feature?[x]",
        "bad\\ref",
    ] {
        assert!(!is_safe_git_ref(rev), "{rev:?} should be rejected");
    }
}

#[tokio::test]
async fn registry_skill_diff_returns_error_for_nonexistent_skill() {
    let root = std::env::temp_dir().join(format!("loom-diff-nopath-{}", Uuid::new_v4()));
    fs::create_dir_all(root.join("skills/other")).unwrap();

    let git = |args: &[&str]| git_ok(&root, args);

    git(&["init"]);
    git(&["config", "user.email", "test@example.com"]);
    git(&["config", "user.name", "Test"]);

    fs::write(root.join("skills/other/other.md"), "v1\n").unwrap();
    git(&["add", "-A"]);
    git(&["commit", "-m", "initial"]);
    let rev_a = String::from_utf8_lossy(&git(&["rev-parse", "HEAD"]).stdout)
        .trim()
        .to_string();

    fs::write(root.join("skills/other/other.md"), "v2\n").unwrap();
    git(&["add", "-A"]);
    git(&["commit", "-m", "update"]);
    let rev_b = String::from_utf8_lossy(&git(&["rev-parse", "HEAD"]).stdout)
        .trim()
        .to_string();

    let state = make_state(&root);
    let (status, Json(payload)) = registry_skill_diff(
        AxumPath("nonexistent".to_string()),
        Query(super::super::DiffParams {
            rev_a: Some(rev_a),
            rev_b: Some(rev_b),
        }),
        State(state),
    )
    .await;

    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(payload["ok"], json!(false));
    assert_eq!(payload["error"]["code"], json!("GIT_DIFF_FAILED"));

    let _ = fs::remove_dir_all(&root);
}

#[tokio::test]
async fn registry_skill_diff_rejects_malformed_rev_a() {
    let root = std::env::temp_dir().join(format!("loom-diff-bad-rev-{}", Uuid::new_v4()));
    fs::create_dir_all(&root).unwrap();
    let state = make_state(&root);

    let (status, Json(payload)) = registry_skill_diff(
        AxumPath("foo".to_string()),
        Query(super::super::DiffParams {
            rev_a: Some("invalid!rev".to_string()),
            rev_b: None,
        }),
        State(state),
    )
    .await;

    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(payload["ok"], json!(false));
    assert_eq!(payload["error"]["code"], json!("GIT_DIFF_FAILED"));

    let _ = fs::remove_dir_all(&root);
}

#[tokio::test]
async fn registry_skill_diff_rejects_dot_boundary_refs_before_building_range() {
    let root = std::env::temp_dir().join(format!("loom-diff-dot-range-{}", Uuid::new_v4()));
    fs::create_dir_all(root.join("skills/foo")).unwrap();

    let git = |args: &[&str]| git_ok(&root, args);

    git(&["init"]);
    git(&["checkout", "-b", "main"]);
    git(&["config", "user.email", "test@example.com"]);
    git(&["config", "user.name", "Test"]);

    fs::write(root.join("skills/foo/foo.md"), "line one\n").unwrap();
    git(&["add", "-A"]);
    git(&["commit", "-m", "initial"]);

    git(&["checkout", "-b", "feature"]);
    fs::write(root.join("skills/foo/foo.md"), "line one\nline two\n").unwrap();
    git(&["add", "-A"]);
    git(&["commit", "-m", "add line two"]);

    for (rev_a, rev_b) in [("main.", "feature"), ("main", ".feature")] {
        let state = make_state(&root);
        let (status, Json(payload)) = registry_skill_diff(
            AxumPath("foo".to_string()),
            Query(super::super::DiffParams {
                rev_a: Some(rev_a.to_string()),
                rev_b: Some(rev_b.to_string()),
            }),
            State(state),
        )
        .await;

        assert_eq!(
            status,
            StatusCode::BAD_REQUEST,
            "{rev_a:?}..{rev_b:?} must be rejected before git diff"
        );
        assert_eq!(payload["ok"], json!(false));
        assert_eq!(payload["error"]["code"], json!("GIT_DIFF_FAILED"));
    }

    let _ = fs::remove_dir_all(&root);
}

#[tokio::test]
async fn registry_skill_diff_returns_diff_for_two_commits() {
    let root = std::env::temp_dir().join(format!("loom-diff-integ-{}", Uuid::new_v4()));
    fs::create_dir_all(root.join("skills/foo")).unwrap();

    let git = |args: &[&str]| git_ok(&root, args);

    git(&["init"]);
    git(&["config", "user.email", "test@example.com"]);
    git(&["config", "user.name", "Test"]);

    fs::write(root.join("skills/foo/foo.md"), "line one\n").unwrap();
    git(&["add", "-A"]);
    git(&["commit", "-m", "initial"]);

    let rev_a = String::from_utf8_lossy(&git(&["rev-parse", "HEAD"]).stdout)
        .trim()
        .to_string();

    fs::write(root.join("skills/foo/foo.md"), "line one\nline two\n").unwrap();
    git(&["add", "-A"]);
    git(&["commit", "-m", "add line two"]);

    let rev_b = String::from_utf8_lossy(&git(&["rev-parse", "HEAD"]).stdout)
        .trim()
        .to_string();

    let state = make_state(&root);
    let (status, Json(payload)) = registry_skill_diff(
        AxumPath("foo".to_string()),
        Query(super::super::DiffParams {
            rev_a: Some(rev_a),
            rev_b: Some(rev_b),
        }),
        State(state),
    )
    .await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(payload["ok"], json!(true));
    let files = payload["data"]["files"].as_array().expect("files array");
    assert_eq!(files.len(), 1, "one file changed");
    assert_eq!(files[0]["added"], json!(1));
    let all_lines: Vec<&str> = files[0]["hunks"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|h| h["lines"].as_array().unwrap())
        .filter_map(|l| l.as_str())
        .collect();
    assert!(
        all_lines.iter().any(|l| l.contains("line two")),
        "diff must contain the added line"
    );

    let _ = fs::remove_dir_all(&root);
}

#[tokio::test]
async fn registry_skill_diff_accepts_release_and_snapshot_tag_refs() {
    let root = std::env::temp_dir().join(format!("loom-diff-tag-{}", Uuid::new_v4()));
    fs::create_dir_all(root.join("skills/foo")).unwrap();

    let git = |args: &[&str]| git_ok(&root, args);

    git(&["init"]);
    git(&["config", "user.email", "test@example.com"]);
    git(&["config", "user.name", "Test"]);

    fs::write(root.join("skills/foo/foo.md"), "line one\n").unwrap();
    git(&["add", "-A"]);
    git(&["commit", "-m", "initial"]);
    git(&["tag", "release/foo/v1.0.0"]);

    fs::write(root.join("skills/foo/foo.md"), "line one\nline two\n").unwrap();
    git(&["add", "-A"]);
    git(&["commit", "-m", "add line two"]);
    git(&["tag", "snapshot/foo/20260516-deadbee"]);

    let state = make_state(&root);
    let (status, Json(payload)) = registry_skill_diff(
        AxumPath("foo".to_string()),
        Query(super::super::DiffParams {
            rev_a: Some("release/foo/v1.0.0".to_string()),
            rev_b: Some("snapshot/foo/20260516-deadbee".to_string()),
        }),
        State(state),
    )
    .await;

    assert_eq!(status, StatusCode::OK, "{payload}");
    assert_eq!(payload["ok"], json!(true));
    assert_eq!(payload["data"]["rev_a"].as_str().map(|s| s.len()), Some(40));
    assert_eq!(payload["data"]["rev_b"].as_str().map(|s| s.len()), Some(40));
    let files = payload["data"]["files"].as_array().expect("files array");
    assert_eq!(files[0]["added"], json!(1));

    let _ = fs::remove_dir_all(&root);
}
