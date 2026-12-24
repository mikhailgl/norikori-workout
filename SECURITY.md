# Security and privacy

This is an independent self-hosted workout-only source preview, not a production deployment or a clinical or diagnostic product.
Review the README's authentication and retention requirements before use.

- Keep tokens, credentials, raw health records, SQLite data/backups and
  log files out of Git, releases, bug reports and screenshots.
- Use separate synthetic identities and dedicated issuer/client/resource
  during development; never weaken token ownership, revision or replay guards.
- Preserve the user's explicit control over writes, deletion and any data
  transmitted to their connected chat host. A data clear is logical
  deletion of records, not erasure of past chat transcripts or backups.
- Review dependencies and secure the operator's disk, backup and ingress.

Do not report a security flaw by publishing exploit instructions or sensitive
data in a public issue. When enabled on the repository, use GitHub Security > Advisories > Report a
vulnerability for a private report. If the button is unavailable, ask the
maintainer for a private reporting route without posting secrets, personal
data or reproduction instructions. The maintainer should enable and verify
private vulnerability reporting when the repository becomes public.
No response SLA is promised.

The README and release checklist distinguish local protocol/browser proof
from still-pending real host OAuth and mobile acceptance. No deployment,
security certification or blanket assurance is claimed.
