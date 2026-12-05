# Terminal federation — canonical worklog

2026-12-03: direct main commits authorized. No new Python implementation. Consolidate SSH/SFTP on Node.js/ssh2 after deployment inventory, security and parity tests; retain legacy Python until safe cutover.

## Roadmap

- [x] 00 Targeted static audit (runtime unverified).
- [ ] 01 Fix terminal escape bytes, input loss, connection status and mount lifecycle; unit tests.
- [ ] 02 Identify deployed gateway; validate host pin rejection, tickets, ready/resize/exit, SFTP parity and rollback; retire Python only after verification.
- [ ] 03 Extract terminal UI/core into Shell; versioned transport contract; compare Ghostty and xterm on Safari.
- [ ] 04 Federate via existing registry, immutable manifests and scoped CSS.
- [ ] 05 Mobile keyboard, sticky modifiers, gestures, profiles and ZLE integration.
- [ ] 06 Persistent sessions and authenticated reattach; never replay input automatically.
- [ ] 07 Sandbox isolated adapter.
- [ ] 08 Shell documentation playground.
- [ ] 09 Remove duplicates after acceptance.

Shell owns UI/keymaps; Rodverse owns SSH/SFTP authorization; Orb retains controlled automation; Sandbox owns isolated runtime. Record paths, commits, tests, deployment evidence, blockers and next steps per increment. Never log secrets or terminal payloads.

## Baseline

RemoteTerminal has double-escaped control bytes and silent input rejection; TerminalPage has hardcoded status and unmounts terminal on editor switch. Python gateway lacks ready frame and host pinning requires negative test. No runtime validation yet.

Companion logs: [Shell](https://github.com/rodkisten/shell/blob/main/docs/TERMINAL_WORKLOG.md), [Orb](https://github.com/rodkisten/orb/blob/main/docs/terminal-integration.md), [RodSandbox](https://github.com/rodkisten/rodsandbox/blob/main/docs/terminal-integration.md).

## 2026-12-03 — 01.1–01.4 implemented, verification pending

- 5de143d: correct toolbar control bytes.
- 090b375: explicit input rejection on unavailable/congested sockets, UTF-8 byte budget, send failure notice, connection status callback. No replay.
- d126fc3: real connection status in header; keep terminal mounted across editor tabs. Switching targets still closes SSH. Hidden terminal resize behavior requires device validation.
- Publication fallback: GitHub contents API, sequential commits because Orb publication and atomic tree retrieval failed. No Python changes. Unit tests, build, deployment and Safari validation pending. Next: 01.5–01.6.

## 2026-12-03 — 01.5 transport unit coverage

- a8cdf28: reusable terminalTransport.ts; ASCII Ctrl encoding, UTF-8 frame limits, bounded send, no retry, valid resize only.
- ab8fad6: seven Vitest cases covering all toolbar bytes, Unicode, disconnected input, single send, congestion, failed send and hidden resize.
- f3def6f: RemoteTerminal consumes helpers and preserves last valid dimensions.
- Run from apps/manage: `npx vitest run src/features/terminal/terminalTransport.test.ts`; full validation `npm test` and `npm run build`. Tests authored, not executed here. Component lifecycle and Safari acceptance remain pending. No Python changes. Next: CI/build and gateway inventory.

## 2026-12-03 — 02.1 Node gateway inventory and hardening

- Node gateway has SSH/PTY, ticket replay protection and host pinning but no /files endpoint. Manage expects list/read/write via authenticated HTTPS bridge. Do not cut over until SFTP parity and deployment inventory are verified.
- ad6d46a: correct double-escaped path control-character validation in Manage.
- dddfe89: minimal loopback health endpoint, bounded stderr output, explicit not-ready input error and close on SSH stream backpressure (no replay; accepted buffered input may have uncertain delivery).
- Host Agent rodverse checkout probe returned HTTP 400; live gateway identity and test execution remain unverified. Next: Node SFTP contract and negative security tests. No Python changes.

## 2026-12-03 — 02.2 Node SFTP read-only baseline

- f0941c7: files.mjs authenticated bounded JSON handler, allowlist, absolute path validation, separate concurrency cap of three, timeout, bounded directory enumeration, regular-file UTF-8 reads and SHA-256 versions. Symlinks/special entries omitted from listings; lstat/open race remains to review.
- 38f6599: wire POST /files to pinned ssh2 connection. Write explicitly unavailable (503); do not cut over legacy gateway yet. No new dependencies or Python changes.
- Tests and live SSH validation pending; next implement conditional atomic write and negative tests. Do not claim strict compare-and-swap against external writers: SFTP rename alone cannot guarantee it.

## 2026-12-03 — 02.3 conditional SFTP write

- 5e2e713: enable write operation with SHA-256 version checks before and immediately before replacement, exclusive same-directory temporary file, chunked writes, ordinary permission bits, OpenSSH atomic rename extension, best-effort cleanup and per-target/path in-process write lock (423).
- No non-atomic fallback. External writers and path aliases can still race; this is optimistic conflict detection, not strict CAS. Ownership/ACL/xattrs are not preserved; timeout or disconnect may leave a temporary file or uncertain outcome. No automatic retries. Verify ssh2 API compatibility and real server behavior before cutover. No Python changes. Next: unit and integration security tests.

## 2026-12-03 — 02.4 SFTP unit coverage

- 4ce0329: 14 native node:test cases with in-memory SFTP fixtures, including path/auth rejection, UTF-8/BOM, size limits, atomic writes, stale/external version conflict, temporary cleanup, directory filtering/limits, HTTP allowlist and concurrent write rejection.
- f2375e2: npm test in apps/manage-terminal-gateway. No dependencies added. Tests authored but not executed; actual ssh2 host-key rejection, ticket replay, real SFTP permissions and live gateway cutover still require integration validation. No Python changes.

## 2026-12-03 — 02.5 operational inventory

- User confirmed gateway npm test passed on VM (14 unit cases; raw output not independently inspected).
- Legacy installer documents photointel-ssh.service, /etc/photointel-ssh.env and loopback 8789. Actual deployment still unknown.
- 046221c: read-only inventory script, no credentials printed. Proposed candidate port 8791, subject to availability; keep existing tunnel and service unchanged until real SSH/SFTP and negative tests pass. No Python changes.

## 2026-12-03 — 02.6 candidate provisioning

- VM inventory supplied by user: 8789 occupied by Node (Orb MCP suspected), 8791 free, neither gateway unit nor legacy config found on this VM. Other hosts unverified.
- 856cb04: staged Debian installer, dedicated unprivileged user, tests before copying, protected config, no automatic start or tunnel changes. Requires system-accessible Node >=24; mise under /home is deliberately rejected. Without a lockfile dependency resolution is not reproducible; verify before production.
- Added hardened systemd template. Infisical provisioning, runtime installation, real SSH smoke and Orb project registration pending. No infrastructure changed; no Python added.

## 02.7 — local installation and SSH identity

User-provided VPS evidence: dedicated Node 24.22.3/npm 11.19.1; installer completed, 14/14 tests passed; systemd unit loaded/inactive. Local SSH port 22, dedicated key authorized once, pinned ED25519 authentication succeeded and negative host verification rejected. Both gateway connection paths now restrict negotiation to ED25519; default port 8791. Reinstall updated source before activation. Secret synchronization, full PTY/SFTP integration, Access and tunnel remain pending. Orb registry updated locally but API still returns 400.

## 02.8 — Local integration verified (2026-12-03)

VPS evidence supplied by operator: Node 24.22.3, systemd active on loopback 8791, PID 3905831. At d15f951, 14/14 unit tests and all five smoke checks passed: health, unauthenticated WebSocket rejection, PTY/resize, ticket replay rejection, SFTP list/read/write/version conflict. Prior SFTP 503 resolved after SSH_FX_EOF handling. Added regression test (execution pending). Local secret configured; Infisical synchronization, Access policy, Tunnel and browser validation remain pending. Do not publish origin until Access service authentication is verified.

## 02.9 — Credential bootstrap CLI verified (2026-12-04)

Orb main d42317e: Node 24 operator CLI, fixed Infisical prod/terminal scope, create-only HMAC and unified JSON credential pair, Cloudflare inventory checks, no automatic retries, local apply lock and reconciliation on uncertain outcomes. All 40 mocked tests passed locally and on the real VPS using Node v24.22.3 (Orb exec faf6a0cd-e5e0-49cb-a867-72047923cb36). Host checkout clean at d42317e. See Orb docs/runbooks/terminal-secret-provisioning.md. No real credentials, DNS, Access policy or tunnel config modified. Dedicated Infisical scoped bootstrap identity and Cloudflare API token still need confirmation through trusted local channels. Actual dry-run/apply and remote authentication are not yet validated. Existing gateway and legacy ingress remain untouched. No Python added.

## 03.0 — Worker bridge/security and cutover gates (2026-12-04)

- Manage main 946074a: shared HTTPS gateway config, complete service credential gate, no redirects with credentials, authenticated-subject HMAC ticket verification before WebSocket forwarding, streaming byte limits and strict file bridge response projection. 11/11 dependency-free Node 24 mocked Worker route tests passed locally. Worker build, full Vitest suite and actual Cloudflare upgrade remain unverified; Orb Host Agent and isolated Runner both rejected rodverse jobs with HTTP 400. No deployment triggered.
- Gateway smoke 132a388: fixed remote mode via dedicated Access service headers supplied through private stdin pipe; tests unauthenticated gateway upgrade rejection, PTY/resize, replay and isolated SFTP list/read/write/conflict. Syntax verified; remote mode not executed. Local smoke on d15f951 remains the last real gateway evidence.
- Orb main 99bf97f: pure Access-policy, tunnel-preservation and DNS plans; guarded cutover CLI, verified local allowlist/HMAC and Infisical pair, negative and positive edge health, real smoke prerequisite, bulk update five Worker secret bindings, stable deployment guard, lock and reconciliation metadata. 54/54 mocked tests passed on VPS Node 24 (Orb job 7934c7e8-43c4-4d5d-a6ea-aadc30476e4b). No external mutations.
- Live read-only inventory: terminal hostname, dedicated Access app and token absent; tunnel revision 3 unchanged. photointel-manage has four terminal secret bindings but lacks MANAGE_TERMINAL_GATEWAY_SECRET. Current deployment/version recorded in Orb runbook; do not use stale IDs for apply.
- Remaining operational gates: dedicated Infisical identity + least-privilege API credentials via trusted local channel, real bootstrap dry-run/apply, Access policy/ingress/DNS apply and verification, deploy reviewed Manage code and remote smoke, bulk Worker secret cutover, iPhone Safari acceptance, rollback verification and explicit legacy retirement. No Python added. Preserve legacy gateway and other routes.

## 03.1 — Mobile input and release ownership (2026-12-04)

- Push CI at de881aa completed successfully; production deployment was skipped. Live Cloudflare domain inventory confirms photos-manage.migos.club is photointel-manage, while manage.migos.club is the shortlink Worker. Live terminal ingress and full credentials were not yet present.
- Correct xterm Ctrl/Alt arrows, Home/End SS3 and modified Backspace; add direct Atuin and autosuggest keys. One-shot modifier state and WebSocket readiness use refs to avoid stale renders. Resend current dimensions on ready. No automatic shell input replay.
- Routine Manage release now preserves externally provisioned terminal bindings rather than reapplying old gateway values. The configuration parser accepts only the exact legacy/new HTTPS origins, and preview strips both private namespaces entirely. Wrangler's keep-vars behavior preserves existing variables and secrets.
- Node 24.22.3 local tests: 5 mobile input and 33 environment/config tests passed; adapter syntax passed. Full CI, real device validation and protected gateway cutover remain pending. No Python added. No live Cloudflare changes.


## 03.2 — Manage published, edge activation automated (2026-12-05)

- Manage release c1f97490: manual Actions run 47514297775 and build/deploy succeeded. Cloudflare independently confirms production deployment 3d4fb792-9e59-4caa-9306-1547ba29314a, version ba2f54bf-8d2e-448a-b68b-f088d04222a4 at 100%. Test UI at https://photos-manage.migos.club/terminal. Actual SSH connection is not yet enabled.
- Manage typecheck passed on real VPS checkout at 49e7f160 (Orb exec b6bebc70-0099-499b-9b1c-aeeee3013006); terminal and Prettier CI checks passed at c1f97490. Photos Web deployment failure is isolated to GCP WIF authentication; it is not a Manage build failure.
- Post-deployment read-only Cloudflare inventory: terminal DNS, Access application and dedicated service token absent; tunnel revision 3 with two protected existing routes and 404 fallback; four terminal bindings remain, HMAC binding absent.
- Orb main 552d346: Node 24 guarded edge activation CLI with vault/HMAC matching, local health check, complete inventory, overlap detection, strict Access service policy, revision rechecks, DNS last, post-write verification, reconciliation lock. Seven new mocked tests passed locally; all 61 terminal provisioning tests passed on the real VPS (Orb exec 713de931-463c-4099-832c-5837d2c6d711). Synced Orb typecheck passed at 552d346 (job 114b9b6e-9962-4ab4-889a-8ea46d7c3f4f). Real credentials not supplied and no external mutations executed.
- Remaining: scoped Infisical identity and API tokens through trusted local channel; run credential bootstrap, edge dry-run/apply, remote smoke and reviewed Worker cutover; Safari acceptance. See Orb runbook. Preserve legacy gateway.
