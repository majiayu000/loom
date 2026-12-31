#![cfg(unix)]

mod common;

use std::fs;
use std::os::unix::fs::symlink;
use std::process::Command;

use common::TestDir;

#[test]
fn installer_rejects_directory_at_binary_path_before_downloading() {
    let temp = TestDir::new("installer-directory-destination");
    let bin = temp.path().join("bin");
    let dest = bin.join("loom");
    let other = temp.path().join("existing directory");
    let data = temp.path().join("data");
    fs::create_dir_all(&bin).unwrap();
    fs::create_dir(&other).unwrap();

    for alias in [false, true] {
        if alias {
            symlink(&other, &dest).unwrap();
        } else {
            fs::create_dir(&dest).unwrap();
        }
        let result = Command::new("sh")
            .arg("scripts/install.sh")
            .args(["--version", "9.8.7", "--target", "fixture-target"])
            .arg("--bin-dir")
            .arg(&bin)
            .arg("--data-dir")
            .arg(&data)
            .env("LOOM_INSTALL_BASE_URL", "file:///nonexistent-loom-release")
            .output()
            .unwrap();
        let stderr = String::from_utf8_lossy(&result.stderr);
        assert!(!result.status.success());
        let diagnostic = "binary destination is a directory";
        assert!(stderr.contains(diagnostic), "{stderr}");
        assert!(!String::from_utf8_lossy(&result.stdout).contains("Downloading"));
        assert!(dest.read_dir().unwrap().next().is_none());
        assert!(!data.exists());
        if !alias {
            fs::remove_dir(&dest).unwrap();
        }
    }
}
