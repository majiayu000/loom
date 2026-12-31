# Releasing Loom

Loom is distributed as the `skillloom` crate with a `loom` binary.

## Release Surfaces

- GitHub Release: built from tags matching `v*.*.*`; each archive includes the `loom` binary, README/LICENSE, the first-party Agent Skill, and its CLI contract.
- crates.io: published through [trusted publishing](https://crates.io/docs/trusted-publishing), without a stored token.
- Homebrew: opens a `loom` formula PR against `majiayu000/homebrew-tap` when `HOMEBREW_TAP_TOKEN` is configured.

GitHub Release archives are the preferred install path. They are built with the Panel frontend bundled into the Rust binary and smoke-tested before upload. The release workflow publishes:

- `skillloom-<version>-aarch64-apple-darwin.tar.gz`
- `skillloom-<version>-x86_64-apple-darwin.tar.gz`
- `skillloom-<version>-x86_64-unknown-linux-gnu.tar.gz`
- `SHA256SUMS`

The public one-command installer at `scripts/install.sh` detects the supported host target, verifies the matching archive against `SHA256SUMS`, and installs the binary plus bundled Skill/contract data without requiring `sudo`.

Linux release archives require glibc 2.39 or newer, matching the published 0.3.0 binary; `scripts/perf-smoke.sh` fails if a build needs more. The x86_64 Linux build keeps unwind tables and their lookup header, uses frame pointers to reduce stack-access and unwind-record size, and folds identical functions with Rust's bundled LLD. It also uses `-z pack-relative-relocs` to compress ELF relative relocations while retaining PIE/ASLR and RELRO. The RELR encoding needs glibc 2.36 or newer, so it does not raise the archive's existing glibc requirement. Keep the Linux flags in this workflow, `Makefile`, and `scripts/perf-smoke.sh` aligned.

`make perf-smoke` checks a real release-binary panic before the 6,452,224-byte ceiling. It redirects stdout to `/dev/full` in a temporary registry and requires an abort with multiple backtrace frames. Disabling the unwind lookup header fails this probe even if `.eh_frame` still exists. Cold startup, registry reads, and the Panel gzip ceiling remain separate checks in the same script.

The release workflow also creates GitHub artifact attestations for the `.tar.gz` archives. The Homebrew formula installs the `loom` binary from GitHub Release archives. The crate name remains `skillloom` because `loom` is already used by an unrelated crates.io package.

## One-Time Setup

Register a trusted publisher in the crates.io settings of `skillloom`: owner `majiayu000`, repository `loom`, workflow `release.yml`, no environment. Renaming the workflow file or adding an environment to the `crates-io` job requires updating this registration.

Configure repository secrets:

- `HOMEBREW_TAP_TOKEN`: GitHub token allowed to push branches and open PRs in `majiayu000/homebrew-tap`.

## Release Steps

1. Set the same release version in `Cargo.toml`, `desktop/Cargo.toml`, and `desktop/tauri.conf.json`; update the root and desktop `Cargo.lock` package entries to match.
2. From the repository root, run local verification:

   ```bash
   make panel-typecheck panel-lint panel-test panel-build &&
     make fmt-check lint test e2e &&
     cargo publish --dry-run --locked
   ```

3. Commit the version bump.
4. Tag and push:

   ```bash
   git tag -a vX.Y.Z -m "Release vX.Y.Z"
   git push origin main --tags
   ```

5. Watch the `Release` and `Desktop Release` workflows. Verify the desktop asset is named `Loom_<version>_aarch64.dmg` and the app's `CFBundleShortVersionString` and `CFBundleVersion` match the release version and bundled CLI.
6. Merge the Homebrew tap PR if the workflow opens one.

The `crates-io` job fails if crates.io rejects the trusted publisher or the upload. A missing `HOMEBREW_TAP_TOKEN` produces an explicit workflow warning and job summary, so a green release workflow does not prove that Homebrew was updated. Check crates.io and Homebrew independently before advertising those install paths.
The `distribution-readiness` job also queries the just-published GitHub Release and fails if any supported archive or `SHA256SUMS` is absent, if the recommended installer disappears from README, or if README advertises Homebrew without a live formula. It then runs the public installer against the uploaded Linux archive and executes the installed binary while checking the bundled Skill and contract paths.

## Install Checks

Every archive contains `contract-manifest.json`, `contracts/agent-command-surfaces.toml`,
and `skills/loom-registry`. Run `python3 scripts/release-contract.py verify --bundle
<extracted-root>` before install; verification fails closed on missing or mismatched
binary, Skill metadata/tree, inventory, target, or compatibility data. Homebrew installs
the same three contract assets under `share/loom`.

After the release is published:

```bash
tag=vX.Y.Z
version="${tag#v}"
target=aarch64-apple-darwin
archive="skillloom-${version}-${target}.tar.gz"

gh release download "$tag" --repo majiayu000/loom --pattern "$archive" --pattern SHA256SUMS
shasum -a 256 -c SHA256SUMS --ignore-missing
gh attestation verify "$archive" --repo majiayu000/loom

tmp="$(mktemp -d)"
tar -C "$tmp" -xzf "$archive"
bin="$tmp/skillloom-${version}-${target}/loom"
"$bin" --version
"$bin" --help >/dev/null
root="$(mktemp -d)"
"$bin" --json --root "$root" workspace status >/dev/null
"$bin" --root "$root" panel --port 0 >/tmp/loom-panel-smoke.log 2>&1 &
panel_pid="$!"
sleep 1
kill -0 "$panel_pid"
kill "$panel_pid"
wait "$panel_pid" 2>/dev/null || true
```

After the Homebrew PR is merged:

```bash
brew install majiayu000/tap/loom
loom --help
loom --version
```

`cargo install --path .` from a current source checkout remains supported, but it is not the recommended first install path for users who want a guaranteed bundled Panel. The default `panel` feature requires the Panel frontend inputs and Bun during compile time and fails closed if fresh assets cannot be produced. A CLI-only binary is an explicit opt-in with `--no-default-features`. Do not advertise `cargo install skillloom` as current until the `crates-io` job has published that version.

## Future Install Surfaces

Only add `cargo-binstall` metadata after a tagged GitHub Release has been downloaded and verified with the archive layout above. The metadata must point at `skillloom-<version>-<target>.tar.gz` and install the nested `loom` binary from `skillloom-<version>-<target>/loom`.
