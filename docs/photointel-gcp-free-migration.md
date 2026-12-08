# PhotoIntel GCP-free migration

## Scope
Restore PhotoIntel within Rodverse using Orb, VPS and Cloudflare. Preserve existing catalog, media and inference contracts. No GCP billing reactivation.

## Observed integration points
`apps/api/src/photointel/services/`: cloud_dispatch.py, cloud_logs.py, fcm_notify.py, session_store.py, task_runner.py, leases.py, outbox.py, inference.py, media.py. Inspect implementations before replacing adapters.

## Milestones
- [ ] Inventory GCP dependencies, deployment manifests, secret names (never values), database and R2 connectivity; review PR #264 for obsolete GCP secret pull.
- [ ] Recover credentials into Infisical or protected VPS environment; verify backups and read-only catalog access.
- [ ] Add isolated Docker runtime, health checks, resource limits, persistent session storage and rollback.
- [ ] Replace cloud dispatch/logging with Orb-compatible adapters; preserve job idempotency, leases and outbox.
- [ ] Replace scheduler and operational notifications; keep workers disabled by default until verified.
- [ ] Configure authenticated Cloudflare Tunnel/relay; verify origin authentication and private media access.
- [ ] Validate API, gallery, sync, thumbnails, inference and search; run VPS tests and applicable typechecks.
- [ ] Enable workers incrementally; integrate Media and CLI only after recovery.

## Safety gates
No destructive database migrations, bulk sync, public buckets, secret logging or production cutover until connectivity, backups, auth and resource headroom are verified. Preserve existing domains and data. Roll back by stopping new workers and reverting runtime configuration; never reactivate GCP automatically.

## Status
Initial repository tree inspected; runtime, credentials and data integrity remain unverified. This document is a plan, not an implementation.
