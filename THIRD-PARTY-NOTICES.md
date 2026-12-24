# Third-party dependency and provenance notices
The archive includes first-party-derived workout source modules, the original
custom zero-dependency MCP Apps postMessage bridge, R2's cleaned workout CSS,
canonical DTOs and narrowly copied OAuth verification pattern. New local
SQLite/store, consent, plugin tool installer and testing code are separate.
The build includes the bundled browser JavaScript/CSS/HTML made from these
source files with no external runtime browser imports. No fonts, media,
provider code, model SDKs, installed packages, third-party binaries, secrets
or health data are distributed.

Direct Python dependencies resolved by the operator, not shipped here:
MCP Python SDK 2.3.0 (MIT; https://pypi.org/project/mcp/2.3.0/), Pydantic
(MIT; https://github.com/pydantic/pydantic), Starlette 1.3.1 (BSD-3-Clause;
https://github.com/encode/starlette), Uvicorn (BSD-3-Clause;
https://github.com/encode/uvicorn), PyJWT 2.15.1 (MIT;
https://github.com/jpadilla/pyjwt), cryptography 50.0.0 (Apache-2.0 OR BSD-3-Clause;
https://github.com/pyca/cryptography). These identifiers were checked
against installed package metadata; independently acquired packages
retain their own licensing and notices. Build tool esbuild (MIT;
https://github.com/evanw/esbuild) is pinned with npm integrity, derived
from the original locked esbuild-only dependency closure; no node_modules
distributed. Playwright (Apache-2.0; https://github.com/microsoft/playwright)
is optional test-only and not bundled. Review source provenance and applicable notices/security independently
before release.
The licensor has confirmed ownership or permission to distribute the exported
first-party source and assets under PolyForm Noncommercial 1.0.0. Third-party
dependencies retain their own separate licenses; no third-party marks or
independently licensed material are relicensed by this statement.

## Tested installed package metadata (2026-12-23)

These packages, including test tooling and pip, were installed independently
for verification. None of the package distributions is included in this
source export. Refer to each upstream package for its authoritative license
and any required notices. The list is informative, not a cross-platform
resolution lock. Certifi uses MPL-2.0; no certifi source is modified or
bundled in the widget.

| Package | Tested version | Declared license |
| --- | --- | --- |
| annotated-types | 0.8.0 | MIT |
| anyio | 4.16.0 | MIT |
| attrs | 26.1.0 | MIT |
| certifi | 2026.11.20 | MPL-2.0 |
| cffi | 2.1.1 | MIT-0 |
| click | 8.5.1 | BSD-3-Clause |
| cryptography | 50.0.0 | Apache-2.0 OR BSD-3-Clause |
| h11 | 0.16.0 | MIT |
| httpcore | 1.0.9 | BSD-3-Clause |
| httpcore2 | 2.18.2 | BSD-3-Clause |
| httpx | 0.28.1 | BSD-3-Clause |
| httpx2 | 2.18.2 | BSD-3-Clause |
| idna | 3.22 | BSD-3-Clause |
| iniconfig | 2.3.1 | MIT |
| jsonschema | 4.26.0 | MIT |
| jsonschema-specifications | 2025.9.1 | MIT |
| mcp | 2.3.0 | MIT |
| mcp-types | 2.3.0 | MIT |
| opentelemetry-api | 1.46.2 | Apache-2.0 |
| packaging | 26.4 | Apache-2.0 OR BSD-2-Clause |
| pip | 26.3.1 | MIT |
| pluggy | 1.7.0 | MIT |
| pycparser | 3.12 | BSD-3-Clause |
| pydantic | 2.13.5 | MIT |
| pydantic_core | 2.46.5 | MIT |
| Pygments | 2.21.1 | BSD-2-Clause |
| PyJWT | 2.15.1 | MIT |
| pytest | 9.2.0 | MIT |
| python-multipart | 0.0.37 | Apache-2.0 |
| referencing | 0.37.0 | MIT |
| rpds-py | 2026.9.1 | MIT |
| sse-starlette | 4.0.1 | BSD-3-Clause |
| starlette | 1.3.1 | BSD-3-Clause |
| truststore | 0.10.5 | MIT |
| typing-inspection | 0.4.5 | MIT |
| typing_extensions | 4.16.0 | PSF-2.0 |
| uvicorn | 0.34.0 | BSD-3-Clause |
