---
kind: phase
name: phase-03-videos
status: dirty
issue_count: 12
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-22T23:19:45-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-22T23:16:13-03:00"
issues:
  - id: IC-1
    status: open
    summary: "Testing guide prescribes local filesystem storage; TD-03 uses S3/MinIO"
  - id: AMB-1
    status: open
    summary: "Who can stream/download a ready video before publishing exists (phase 04)"
  - id: AMB-2
    status: open
    summary: "Exact upload limit and accepted input are not defined"
  - id: DG-1
    status: open
    summary: "No lookup of a channel by its owner in ChannelsService"
  - id: OQ-1
    status: open
    summary: "TD-01 pending — Background Queue Technology"
  - id: OQ-2
    status: open
    summary: "TD-02 pending — Upload Protocol for Files up to 10GB"
  - id: OQ-3
    status: open
    summary: "TD-03 pending — Object Storage Layout and Endpoints"
  - id: OQ-4
    status: open
    summary: "TD-04 pending — Worker Runtime"
  - id: OQ-5
    status: open
    summary: "TD-05 pending — Metadata Extraction and Thumbnail Generation"
  - id: OQ-6
    status: open
    summary: "TD-06 pending — Unique Video URL Identifier"
  - id: OQ-7
    status: open
    summary: "TD-07 pending — Streaming and Download Delivery"
  - id: OQ-8
    status: open
    summary: "TD-08 pending — Video Status Lifecycle and Failure Handling"
advisories: []
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

- **IC-1** — the testing guide (`references/external-systems.md`) prescribes a local filesystem adapter for storage tests, while the architecture diagram and TD-03 use S3-compatible storage. Explicit choice: (a) test against the real MinIO service and update the guide; (b) add a filesystem adapter used only in tests.

### Ambiguities

- **AMB-1** — "Reprodução via streaming" and "Download do vídeo pelo usuário" do not say who has access, and visibility and publishing only arrive in phase 04. Explicit choice: (a) a `ready` video is accessible to anyone holding its URL, and any other status is visible only to the owner; (b) everything is owner-only until phase 04.
- **AMB-2** — "até 10GB" does not define the byte value nor what counts as a video. Explicit choice: define the limit in bytes and the validation rule.

### Missing Decisions

_None._

### Dependency Gaps

- **DG-1** — videos belong to a channel, but the JWT carries only the user id and phase 02 delivered no lookup of a channel by user. Explicit choice: add the lookup to `ChannelsService`, which owns the entity, or query the channel from the videos module.

### Inherited Constraint Conflicts

_None._

### Unresolved Open Questions

- **OQ-1** — TD-01 pending — Background Queue Technology. Resolution: fill the **Decision:** field of TD-01 via `/plan-resolve 3`.
- **OQ-2** — TD-02 pending — Upload Protocol for Files up to 10GB. Resolution: fill the **Decision:** field of TD-02 via `/plan-resolve 3`.
- **OQ-3** — TD-03 pending — Object Storage Layout and Endpoints. Resolution: fill the **Decision:** field of TD-03 via `/plan-resolve 3`.
- **OQ-4** — TD-04 pending — Worker Runtime. Resolution: fill the **Decision:** field of TD-04 via `/plan-resolve 3`.
- **OQ-5** — TD-05 pending — Metadata Extraction and Thumbnail Generation. Resolution: fill the **Decision:** field of TD-05 via `/plan-resolve 3`.
- **OQ-6** — TD-06 pending — Unique Video URL Identifier. Resolution: fill the **Decision:** field of TD-06 via `/plan-resolve 3`.
- **OQ-7** — TD-07 pending — Streaming and Download Delivery. Resolution: fill the **Decision:** field of TD-07 via `/plan-resolve 3`.
- **OQ-8** — TD-08 pending — Video Status Lifecycle and Failure Handling. Resolution: fill the **Decision:** field of TD-08 via `/plan-resolve 3`.

### UI Coverage Gaps

_None._

## Resolved Issues

_No issues resolved yet._
