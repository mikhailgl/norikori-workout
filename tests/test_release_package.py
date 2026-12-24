"""Verify the exact allowlisted licensed source archive and reproducibility."""
import hashlib
from pathlib import Path
import re
import subprocess
import sys
import zipfile

import package_release

ROOT = Path(__file__).resolve().parents[1]
PREFIX = "norikori-workout-mcp-edition/"


def build(path):
    subprocess.run([sys.executable, str(ROOT / "package_release.py"), str(path)],
                   cwd=ROOT, check=True, capture_output=True, text=True)
    return hashlib.sha256(path.read_bytes()).hexdigest()


def test_manifest_and_deterministic_archive(tmp_path):
    a, b = tmp_path / "a.zip", tmp_path / "b.zip"
    assert build(a) == build(b)
    expected = {PREFIX + p for p in package_release.FILES}
    assert len(expected) == len(package_release.FILES)
    required = {
        ".gitignore", ".github/pull_request_template.md", "README.md",
        "CONTRIBUTING.md", "LICENSE.md", "NOTICE.md", "THIRD-PARTY-NOTICES.md",
        "SECURITY.md", "RELEASE-CHECKLIST.md", "RELEASE-NOTES.md",
        "HOST-SMOKE.md", "dist/workout-widget.html",
    }
    assert required <= set(package_release.FILES)
    assert "LICENSE-PROPOSED.md" not in package_release.FILES
    assert "Required Notice: Copyright (c) 2026 Mikhail Gluskin" in (ROOT / "NOTICE.md").read_text()
    with zipfile.ZipFile(a) as z:
        assert z.testzip() is None
        assert set(z.namelist()) == expected
        for member in z.namelist():
            relative = member.removeprefix(PREFIX)
            path = ROOT / relative
            assert path.is_file() and not path.is_symlink()
            assert not any(x in Path(relative).parts for x in
                           (".git", ".env", "node_modules", "private-data", "__pycache__"))
            assert z.read(member) == path.read_bytes()
            assert not any(re.search(pattern,z.read(member))
                           for pattern in package_release.PRIVATE_PATTERNS)
