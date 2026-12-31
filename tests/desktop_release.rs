#![cfg(unix)]

mod common;

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::process::{Command, Output};

use common::{TestDir, write_file};
use yaml_rust2::{Yaml, YamlLoader};

fn workflow_steps() -> Vec<Yaml> {
    YamlLoader::load_from_str(include_str!("../.github/workflows/desktop-release.yml"))
        .expect("desktop workflow YAML")[0]["jobs"]["macos"]["steps"]
        .as_vec()
        .expect("desktop workflow steps")
        .clone()
}

fn git(repo: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .current_dir(repo)
        .args(args)
        .output()
        .expect("fixture git");
    assert!(output.status.success(), "{args:?}: {output:?}");
    String::from_utf8(output.stdout)
        .expect("git output UTF-8")
        .trim()
        .to_string()
}

fn run_identity(
    event: &str,
    tag: &str,
    release_status: &str,
    move_tag: bool,
) -> (Output, String, String) {
    let fixture = TestDir::new("desktop-release");
    let remote = fixture.path().join("remote");
    let checkout = fixture.path().join("checkout");
    fs::create_dir_all(&remote).expect("remote directory");
    fs::create_dir_all(&checkout).expect("checkout directory");
    git(&remote, &["init", "-b", "main"]);
    git(&remote, &["config", "user.name", "Fixture"]);
    git(
        &remote,
        &["config", "user.email", "fixture@example.invalid"],
    );
    git(
        &remote,
        &[
            "-c",
            "commit.gpgsign=false",
            "commit",
            "--allow-empty",
            "-m",
            "old",
        ],
    );
    git(&remote, &["tag", "-a", "v0.1.0", "-m", "old release"]);
    git(
        &remote,
        &[
            "-c",
            "commit.gpgsign=false",
            "commit",
            "--allow-empty",
            "-m",
            "current",
        ],
    );
    git(&remote, &["tag", "v0.2.0"]);
    git(&remote, &["tag", "-a", "v0.3.0", "-m", "annotated release"]);
    let sha = git(&remote, &["rev-parse", "HEAD"]);
    git(&checkout, &["init"]);
    git(
        &checkout,
        &[
            "remote",
            "add",
            "origin",
            remote.to_str().expect("remote path"),
        ],
    );
    git(
        &checkout,
        &["fetch", "--depth=1", "--no-tags", "origin", "main"],
    );
    git(&checkout, &["checkout", "--detach", "FETCH_HEAD"]);

    let fake_bin = fixture.path().join("bin");
    let gh = fake_bin.join("gh");
    write_file(
        &gh,
        "#!/bin/sh\nprintf '%s\\n' \"$*\" >> \"$GH_CALLS\"\nexit \"$RELEASE_STATUS\"\n",
    );
    fs::set_permissions(&gh, fs::Permissions::from_mode(0o755)).expect("executable gh");
    let output_path = fixture.path().join("output");
    let calls_path = fixture.path().join("gh-calls");
    write_file(&output_path, "");
    write_file(&calls_path, "");
    let mut script = workflow_steps()
        .iter()
        .take_while(|step| step["name"].as_str() != Some("Require Apple signing secrets"))
        .filter_map(|step| step["run"].as_str())
        .collect::<Vec<_>>()
        .join("\n");
    if move_tag {
        script.push_str(
            "\ngit -C \"$FIXTURE_REMOTE\" -c commit.gpgsign=false commit --allow-empty -m moved\ngit -C \"$FIXTURE_REMOTE\" tag -f \"$RELEASE_TAG\"\n",
        );
    }
    if let Some(publication) = workflow_steps()
        .iter()
        .find(|step| step["id"].as_str() == Some("release_publication"))
        .and_then(|step| step["run"].as_str())
    {
        script.push_str("\n: > \"$GITHUB_OUTPUT\"\n");
        script.push_str(publication);
    }
    let output = Command::new("bash")
        .args(["-c", &script])
        .current_dir(&checkout)
        .env(
            "PATH",
            format!(
                "{}:{}",
                fake_bin.display(),
                std::env::var("PATH").expect("PATH")
            ),
        )
        .env("GITHUB_EVENT_NAME", event)
        .env("GITHUB_SHA", sha)
        .env("GITHUB_REF_NAME", "v0.2.0")
        .env("GITHUB_REPOSITORY", "fixture/loom")
        .env("GITHUB_OUTPUT", &output_path)
        .env("RELEASE_TAG", tag)
        .env("RELEASE_STATUS", release_status)
        .env("GH_CALLS", &calls_path)
        .env("FIXTURE_REMOTE", &remote)
        .output()
        .expect("run workflow identity step");
    (
        output,
        fs::read_to_string(output_path).expect("workflow output"),
        fs::read_to_string(calls_path).expect("release queries"),
    )
}

#[test]
fn dispatch_rejects_tag_for_another_commit() {
    let (output, published, calls) = run_identity("workflow_dispatch", "v0.1.0", "0", false);
    assert!(
        !output.status.success(),
        "wrong commit accepted: {output:?}"
    );
    assert!(String::from_utf8_lossy(&output.stderr).contains("does not match"));
    assert!(published.is_empty());
    assert!(calls.is_empty());
}

#[test]
fn dispatch_rejects_missing_tag() {
    let (output, published, calls) = run_identity("workflow_dispatch", "v9.9.9", "0", false);
    assert!(!output.status.success(), "missing tag accepted: {output:?}");
    assert!(published.is_empty());
    assert!(calls.is_empty());
}

#[test]
fn dispatch_rejects_missing_release_and_api_failure() {
    for status in ["1", "2"] {
        let (output, published, calls) = run_identity("workflow_dispatch", "v0.2.0", status, false);
        assert!(
            !output.status.success(),
            "release query failure accepted: {output:?}"
        );
        assert!(published.is_empty());
        assert_eq!(calls, "release view v0.2.0 --repo fixture/loom\n");
    }
}

#[test]
fn dispatch_accepts_matching_lightweight_and_annotated_tags() {
    for tag in ["v0.2.0", "v0.3.0"] {
        let (output, published, calls) = run_identity("workflow_dispatch", tag, "0", false);
        assert!(output.status.success(), "matching tag failed: {output:?}");
        assert_eq!(published, format!("release_tag={tag}\n"));
        assert_eq!(
            calls,
            format!("release view {tag} --repo fixture/loom\n").repeat(2)
        );
    }
}

#[test]
fn blank_dispatch_only_builds_an_artifact() {
    let (output, published, calls) = run_identity("workflow_dispatch", "", "1", false);
    assert!(
        output.status.success(),
        "artifact-only dispatch failed: {output:?}"
    );
    assert!(published.is_empty());
    assert!(calls.is_empty());
}

#[test]
fn tag_push_can_create_a_release_at_the_pushed_commit() {
    let (output, published, calls) = run_identity("push", "", "1", false);
    assert!(output.status.success(), "tag push failed: {output:?}");
    assert_eq!(published, "release_tag=v0.2.0\n");
    assert!(calls.is_empty());
}

#[test]
fn publish_uses_only_the_verified_identity() {
    let steps = workflow_steps();
    let identity = steps
        .iter()
        .position(|step| step["id"].as_str() == Some("release_identity"))
        .expect("identity step");
    let secrets = steps
        .iter()
        .position(|step| step["name"].as_str() == Some("Require Apple signing secrets"))
        .expect("secrets step");
    assert!(identity < secrets);
    assert_eq!(
        steps[identity]["env"]["RELEASE_TAG"].as_str(),
        Some("${{ github.event.inputs.release_tag }}")
    );
    assert_eq!(
        steps[identity]["env"]["GH_TOKEN"].as_str(),
        Some("${{ github.token }}")
    );
    let publication = steps
        .iter()
        .position(|step| step["id"].as_str() == Some("release_publication"))
        .expect("publication identity step");
    assert_eq!(steps[publication]["run"], steps[identity]["run"]);
    assert_eq!(
        steps[publication]["if"].as_str(),
        Some("steps.release_identity.outputs.release_tag != ''")
    );
    assert_eq!(
        steps[publication]["env"]["RELEASE_TAG"].as_str(),
        Some("${{ steps.release_identity.outputs.release_tag }}")
    );
    assert_eq!(
        steps[publication + 1]["name"].as_str(),
        Some("Publish GitHub Release")
    );
    let publish = steps
        .iter()
        .find(|step| step["name"].as_str() == Some("Publish GitHub Release"))
        .expect("publish step");
    assert_eq!(
        publish["if"].as_str(),
        Some("steps.release_publication.outputs.release_tag != ''")
    );
    assert_eq!(
        publish["with"]["tag_name"].as_str(),
        Some("${{ steps.release_publication.outputs.release_tag }}")
    );
    assert_eq!(
        publish["with"]["target_commitish"].as_str(),
        Some("${{ github.event_name == 'push' && github.sha || '' }}")
    );
    assert_eq!(publish["with"]["overwrite_files"].as_bool(), Some(true));
}

#[test]
fn tag_movement_during_build_blocks_publication() {
    for tag in ["v0.2.0", "v0.3.0"] {
        let (output, published, _) = run_identity("workflow_dispatch", tag, "0", true);
        assert!(!output.status.success(), "moved tag accepted: {output:?}");
        assert!(String::from_utf8_lossy(&output.stderr).contains("does not match"));
        assert!(published.is_empty());
    }
}

#[test]
fn cli_assets_publish_whether_or_not_desktop_created_the_release() {
    let workflow = YamlLoader::load_from_str(include_str!("../.github/workflows/release.yml"))
        .expect("release workflow YAML");
    let script = workflow[0]["jobs"]["github-release"]["steps"]
        .as_vec()
        .expect("github-release steps")
        .iter()
        .find(|step| step["name"].as_str() == Some("Publish GitHub release"))
        .and_then(|step| step["run"].as_str())
        .expect("publish script")
        .to_string();

    for (view_status, expected) in [
        (
            "0",
            "release upload v0.3.0 release-assets/a.tar.gz release-assets/b.tar.gz \
             release-assets/SHA256SUMS --repo fixture/loom --clobber",
        ),
        (
            "1",
            "release create v0.3.0 release-assets/a.tar.gz release-assets/b.tar.gz \
             release-assets/SHA256SUMS --repo fixture/loom --verify-tag \
             --title Loom v0.3.0 --notes Release v0.3.0.",
        ),
    ] {
        let fixture = TestDir::new("cli-release-publish");
        for asset in ["a.tar.gz", "b.tar.gz", "SHA256SUMS"] {
            write_file(&fixture.path().join("release-assets").join(asset), asset);
        }
        let fake_bin = fixture.path().join("bin");
        let gh = fake_bin.join("gh");
        write_file(
            &gh,
            "#!/bin/sh\nprintf '%s\\n' \"$*\" >> \"$GH_CALLS\"\nif [ \"$2\" = view ]; then exit \"$VIEW_STATUS\"; fi\n",
        );
        fs::set_permissions(&gh, fs::Permissions::from_mode(0o755)).expect("executable gh");
        let calls_path = fixture.path().join("gh-calls");
        let output = Command::new("bash")
            .args(["-c", &script])
            .current_dir(fixture.path())
            .env(
                "PATH",
                format!(
                    "{}:{}",
                    fake_bin.display(),
                    std::env::var("PATH").expect("PATH")
                ),
            )
            .env("GITHUB_REF_NAME", "v0.3.0")
            .env("GITHUB_REPOSITORY", "fixture/loom")
            .env("GH_CALLS", &calls_path)
            .env("VIEW_STATUS", view_status)
            .output()
            .expect("run publish step");
        assert!(output.status.success(), "publish failed: {output:?}");
        assert_eq!(
            fs::read_to_string(&calls_path).expect("gh calls"),
            format!("release view v0.3.0 --repo fixture/loom\n{expected}\n")
        );
    }
}
