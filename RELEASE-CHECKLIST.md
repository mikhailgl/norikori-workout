# Workout Edition — release readiness

This independent workout-only MCP source preview deliberately omits
nutrition, mental health, wearables, hosted service keys and coach features.
It uses separate operator-owned OAuth, data storage and hosting.

- [x] Licensor Mikhail Gluskin has confirmed rights to distribute and license
  the exported source and assets under PolyForm Noncommercial 1.0.0.
- [x] Unmodified active license text with licensor Required Notice;
  third-party notices retain separate licensing. Contributor workflow included.
- [x] Fresh clean source export, original private history excluded.
- [x] Synthetic signed-token Streamable HTTP and consent regression tests;
  actual browser testing on desktop and mobile viewport, independent
  stale-replay checks, reproducible widget build.
- [x] Dependency advisories reviewed, patched and rescanned: zero known
  vulnerabilities in pip-audit and npm audit on 2026-12-23, not a general
  guarantee. Installed package license metadata documented.
- [ ] Actual dedicated ChatGPT OAuth and native phone rendering remain
  unverified. Complete HOST-SMOKE.md using separate authorized synthetic identities,
  or explicitly label release as a local-tested source preview pending host QA.
  Never claim actual host acceptance without evidence.
- [ ] Verify repository visibility, clean root commit and exact source asset
  before announcing. Enable and verify GitHub private vulnerability reporting
  after public visibility is authorized; do not expose private data.
- [ ] Verify signed-out repository reachability and licensed archive download;
  confirm issue/PR contribution routes. Public source availability does not
  establish hosted app review, hosting uptime, or actual installs.
- [ ] Publish/review hosted app tool metadata separately if ever adding a
  link to this source; do not change existing production plugin automatically.

Do not put credentials, personal data, logs or databases in Git. There is
no bundled telemetry. Actual hosting and AI costs depend on operator services.
