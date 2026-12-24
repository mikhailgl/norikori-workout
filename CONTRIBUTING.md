# Contributing

Thank you for helping improve the separate Workout MCP Edition. The first-party source is available under PolyForm Noncommercial 1.0.0; see LICENSE.md and NOTICE.md. These contribution guidelines do not authorize anyone to disclose private production NoriKori code.

## How to propose a change

1. Look for an existing issue or pull request describing the problem.
2. Fork the source-available repository to your own GitHub account; create a branch for one focused change. Do not fork the private production repository.
3. Follow the README's isolated development setup. Use only generated workout records, test identities and your own dedicated test credentials. Never connect production NoriKori accounts, include credentials or attach real workout or wellness records.
4. Rebuild the widget and run the protocol and consent tests listed in the README. For visual or interactive changes, include desktop/mobile verification and explain which host was actually tested.
5. Open a pull request against main, with a concise description of the problem, change, test evidence and remaining limitations. Maintainer review is required; submitting a PR does not guarantee acceptance.

## Review checklist

- Keep commits small and explain any change to data models, permissions or tool contracts.
- Preserve authenticated ownership, revision checks and deletion/replay safety; add regression tests for the affected path.
- Do not weaken authorization, introduce analytics or transmit records automatically.
- Disclose newly added dependencies and their license notices; avoid copying material for which you do not have distribution rights.
- Do not include real user data, secrets, tokens, logs with identifiers or private production code in diffs, screenshots, issues or PRs.
- A PR is not a production deploy. Deployment and release are separate maintainer decisions.

By submitting a contribution, you confirm that you have the rights to share it and intend to make your contribution available under the same PolyForm Noncommercial 1.0.0 license, with applicable third-party notices preserved. This is not a copyright assignment or a blanket commercial license. Future commercial rights for a contributed change require separate permission. The maintainer may decline changes that have unclear provenance or incompatible terms.

For possible security vulnerabilities, do not publish exploit details or sensitive records in an issue or pull request. Follow SECURITY.md and request a private reporting route if private reporting is unavailable, without including secrets or exploit details.
