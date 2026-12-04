# Terminal (isolated module)

The /terminal UI loads GET /api/terminal/catalog under the existing Cloudflare Access authentication. Configure MANAGE_TERMINAL_VMS as a JSON array, for example:

```json
[{"id":"ubuntu-primary","label":"Ubuntu principal","host":"ubuntu.internal.example","port":22,"username":"rod","hostKeySha256":"SHA256:REPLACE_WITH_ACTUAL_PINNED_FINGERPRINT"}]
```

The full configuration is validated server-side and requires a pinned SSH host-key SHA256 fingerprint. The example fingerprint is a placeholder and will be rejected until replaced with a real fingerprint. Only IDs and labels are returned. Hostnames, SSH usernames, host-key fingerprints and private credentials must stay server-side in the future gateway configuration. No arbitrary hostname input is accepted. The Node gateway supports VM SSH sessions when all five production bindings and protected ingress are configured.

GitHub Codespaces discovery is read-only and optional. Configure `MANAGE_CODESPACES_USER_TOKEN` as a Worker secret with user-scoped `Codespaces: read` permission for GitHub account `rodkisten`. The backend verifies the token owner via `GET /user`, then calls `GET /user/codespaces`. Tokens and machine addresses are never returned to the browser. An installation token is not used for this endpoint. Codespaces cannot be started or connected until the gateway and authorization flow are complete.

## Remaining
- [x] Isolated navigation and responsive UI
- [x] Authenticated read-only VM catalog
- [x] Read-only GitHub Codespaces discovery using dedicated user-scoped token
- [x] Strict VM config validation and pinned-host-key requirement
- [x] Session-intent endpoint that fails closed until gateway is deployed
- [x] Typed terminal frame protocol with input and resize bounds
- [x] Strict VM-only preflight with authenticated origin, payload bounds and no credential issuance
- [x] Secure gateway, WebSocket session lifecycle and replay protection (local smoke)
- [x] WTerm/Ghostty rendering, mobile keyboard and explicit reconnect
- [ ] Physical iPhone/iPad acceptance against the live gateway
- [ ] Build validation and deployment

## Gateway transport

`POST /api/terminal/ticket` issues a 30-second HMAC-SHA256 signed, target-bound ticket only after Cloudflare Access authentication and allowlist checks. The browser upgrades `GET /api/terminal/ws?ticket=...` on the same origin. The Worker forwards to the private HTTPS gateway via WebSocket Upgrade; the gateway must validate the ticket and consume its JTI exactly once. No SSH private key is sent to the browser. Provision all five terminal bindings together using the Orb cutover CLI, and configure the same HMAC secret on the gateway. Routine Manage deployment preserves these externally managed bindings (`--keep-vars`); it does not reapply legacy terminal values from GCP_CONFIG_ENV. The gateway should be restricted to requests from the Worker, not publicly reachable without service authentication.

The UI uses WTerm's React DOM renderer and the Ghostty WASM core loaded asynchronously. The UI blocks terminal rendering until Ghostty initializes. No automatic replay of shell input after disconnect.

## Security hardening

The gateway compares the shared secret in constant time, validates ticket signatures and one-time IDs, and limits session concurrency and idle time. It times out SSH handshakes after 12 seconds. The Worker verifies Cloudflare Access and same-origin WebSocket requests. Never expose the gateway listener publicly or use the example SSH fingerprint as a real pin.

## Node gateway cutover (2026-12-04)

The local Node SSH/SFTP gateway passed health, PTY/resize, replay rejection and SFTP
smoke checks on kvm4. The public Access-protected route and Worker activation
are still deployment gates, not completed integrations.

All five terminal bindings must be present. The gateway URL must be an HTTPS
origin (no credentials, custom port, query, path or fragment). Preflight checks
configuration, not network reachability. The ticket signer and WebSocket proxy
both check the VM allowlist; the proxy additionally verifies HMAC, expiry,
audience and current authenticated email before forwarding. Replay prevention
remains at the gateway. The file bridge bounds actual streamed bytes, not only
Content-Length, and projects responses to the public contract. Redirects are
rejected on all authenticated gateway fetches; never forward browser cookies
or Access JWTs. Successful 101 responses are passed directly through to preserve
the WebSocket handle.

Run `npm run test:terminal` from apps/manage with Node 24 for dependency-free
Worker route unit tests (mock upstream fetch, real TypeScript modules).
The test suite does not emulate Cloudflare's actual WebSocket upgrade runtime.

## Virtual keyboard

Ctrl and Alt toggle one-shot modifiers. The next ordinary key or toolbar arrow
consumes them. Ctrl/Alt+Left or Right emits xterm modifier parameters 5/3;
Home/End emit SS3 sequences matching xterm-256color. Ctrl+Backspace emits
CSI 127;5u and Alt+Backspace ESC DEL. Dedicated Ctrl+R (Atuin), Ctrl+Space
(autosuggestions) and Ctrl+C/D buttons bypass sticky modifiers. Multi-character
pastes and already encoded modified sequences are preserved. Physical-device
keyboard and viewport behavior still need live testing.

Canonical production UI: https://photos-manage.migos.club/terminal.
Deploy using the frontend release workflow explicitly; a successful push build
alone does not publish the Worker. Never activate the new gateway until the
protected ingress and remote smoke checks pass.
