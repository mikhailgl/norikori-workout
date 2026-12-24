"""Build an explicitly allowlisted licensed source zip, no Git history."""
from pathlib import Path
import hashlib
import zipfile
import argparse
import re
ROOT=Path(__file__).resolve().parent
FILES=(
    ".gitignore",
    ".github/pull_request_template.md",
    "README.md",
    "CONTRIBUTING.md",
    "RELEASE-CHECKLIST.md",
    "RELEASE-NOTES.md",
    "SECURITY.md",
    "HOST-SMOKE.md",
    "LICENSE.md",
    "NOTICE.md",
    "THIRD-PARTY-NOTICES.md",
    "package.json",
    "package-lock.json",
    "requirements.txt",
    "requirements-test.txt",
    "build.mjs",
    "package_release.py",
    "dist/workout-widget.html",
    "consent/index.html",
    "consent/consent.css",
    "consent/consent.js",
    "consent/callback.js",
    "workout_mcp/__init__.py",
    "workout_mcp/auth.py",
    "workout_mcp/models.py",
    "workout_mcp/server.py",
    "workout_mcp/store.py",
    "web/widget.html",
    "web/widget.css",
    "web/src/entry.js",
    "web/src/dom.js",
    "web/src/workoutLogic.js",
    "web/src/runtime.js",
    "web/src/host.js",
    "web/src/mcpBridge.js",
    "web/src/widgets/workoutSession.js",
    "web/src/widgets/workoutPlans.js",
    "web/src/widgets/savedWorkout.js",
    "tests/__init__.py",
    "tests/auth_fixture.py",
    "tests/test_protocol.py",
    "tests/browser_server.py",
    "tests/browser.mjs",
    "tests/consent.test.mjs",
    "tests/test_release_package.py",
)
PRIVATE_PATTERNS=(
    rb"-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----",
    rb"\b(?:AKIA|ASIA)[A-Z0-9]{16}\b",rb"\bsk-[A-Za-z0-9_-]{20,}\b",
    rb"\bgh[pousr]_[A-Za-z0-9]{20,}\b",rb"eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.",
    rb"\.supabase\.co\b",rb"app\.norikori\.com",rb"/Users/[A-Za-z0-9_-]+/",
)
def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("output",type=Path)
    args=parser.parse_args()
    archive=args.output.resolve()
    if archive.exists(): raise SystemExit("Refusing to overwrite existing archive")
    if archive.suffix!=".zip":raise SystemExit("Choose a .zip path")
    entries=[]
    for file in FILES:
        path=ROOT/file
        if path.is_symlink() or not path.is_file() or ROOT not in path.resolve().parents:
            raise SystemExit(f"Invalid release member: {file}")
        data=path.read_bytes()
        if any(re.search(pattern,data) for pattern in PRIVATE_PATTERNS):
            raise SystemExit(f"Possible private release material: {file}")
        entries.append((file,data))
    with zipfile.ZipFile(archive,"x",compression=zipfile.ZIP_DEFLATED) as out:
        for name,data in entries:
            item=zipfile.ZipInfo("norikori-workout-mcp-edition/"+name,date_time=(2026,1,1,0,0,0))
            item.compress_type=zipfile.ZIP_DEFLATED
            out.writestr(item,data)
    print(f"{len(entries)} files; SHA256 {hashlib.sha256(archive.read_bytes()).hexdigest()}")
if __name__=="__main__":main()
