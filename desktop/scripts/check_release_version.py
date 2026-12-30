"""Check the configured Tauri bundle version before signing a tagged release."""

import json
import sys


def require_matching_version(tag, config):
    version = config.get("version") if isinstance(config, dict) else None
    if not isinstance(version, str) or not version or tag != "v" + version:
        raise ValueError(f"release tag {tag!r} does not match Tauri bundle version {version!r}")


if __name__ == "__main__":
    try:
        with open(sys.argv[2], encoding="utf-8") as config_file:
            require_matching_version(sys.argv[1], json.load(config_file))
    except (OSError, ValueError) as error:
        sys.exit(str(error))
