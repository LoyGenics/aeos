# Workflow worker on a runner host

How to run `services/workflow-worker` for a deployed AEOS (ADR-0039). The worker hosts
the Temporal worker, the execution-request dispatcher (ADR-0017) and the scheduler for
scheduled operations (ADR-0023). Without it, nothing executes and no schedule fires.
Server-side operations are in [OPERATIONS.md](OPERATIONS.md); local development is in
[LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md).

Status: the service templates were linted (`plutil -lint`, `systemd-analyze verify`) but
not run as services. The token, env file, scheduler and Temporal connection steps below
were executed against a local copy of the production stack on 2026-12-01 (see
OPERATIONS.md, "Drill record"). No provider CLI was probed or logged in and no Work Order ran.

## Where it runs

| Topology | Temporal reached through | When |
|---|---|---|
| **Separate runner host** (recommended) | `aeos-temporal-tunnel` SSH unit to the server's `127.0.0.1:7233` | Agent-written commands never run beside production containers |
| On the Coolify server | `127.0.0.1:7233` directly | Single small server; the worker user needs that host's Docker daemon (root equivalent) |

Either way the worker talks to core-api over HTTPS on the public origin and accepts no
inbound connections. A macOS runner uses a per-user LaunchAgent: it runs only while that
user is logged in, and the Mac must not sleep. Missed schedule times collapse into one
catch-up firing when the worker returns.

## What the owner provides

1. **Host**: Linux with systemd, or macOS. Node.js 26 and pnpm 12, git, Docker (daemon
   reachable by the service user, images `node:22-bookworm-slim` / `ruby:3.3-slim` or the
   registry's `sandbox.image`). On Linux, Claude Code's Bash sandbox needs bubblewrap.
   If it is missing, set `AEOS_CLAUDE_BASH_SANDBOX=remove`. The Linux sandbox has not been
   proven with a real session (GAP_REGISTER).
2. **AEOS checkout** at the commit deployed on the server, with `pnpm install --frozen-lockfile`.
   The worker runs TypeScript from the checkout and reads `governance/` from it.
3. **Provider access** for the service user, only for the backends you will route to:
   - Claude Code: run `claude` once as the service user and sign in, or put
     `ANTHROPIC_API_KEY` in the env file (the CLI then runs `--bare`, API billing).
   - Codex: its own login or `CODEX_API_KEY`, plus `AEOS_CODEX_ALLOW_UNCONFINED_READS=1`
     if you accept unconfined reads (ADR-0021).
   - Gemini: its own login or `GEMINI_API_KEY`.
   - Optional supervised HTTP planning: `AEOS_HTTP_PLANNING_ANTHROPIC_API_KEY`.
4. **Worker token** from core-api (`aeos:workflow_worker:provision`, below). It expires
   after 90 days.
5. **Repository registry** `services/workflow-worker/repositories.local.json`: one entry
   per repository the manager UI may target, with an absolute path on this host, the
   repository ref and verification commands (format: `repositories.example.json`). The
   repositories must be cloned there.
6. **Temporal reachability**: the tunnel unit's key in the server's restricted account,
   or a worker on the server itself.

## Install (Linux, systemd)

```bash
sudo useradd --system --create-home --shell /bin/bash aeos-worker
sudo usermod -aG docker aeos-worker            # root-equivalent: use a dedicated host
sudo install -d -o aeos-worker -g aeos-worker /opt/aeos
sudo -iu aeos-worker sh -c 'git clone https://github.com/LoyGenics/aeos.git /opt/aeos &&
  cd /opt/aeos && git checkout <release-commit> && pnpm install --frozen-lockfile'
sudo -iu aeos-worker claude                     # sign in once (skip with ANTHROPIC_API_KEY)
```

**Token and env file.** On the server (with `svc` from OPERATIONS.md, "Conventions"),
create the token into the core-api container's `tmp/`:

```bash
docker exec "$(svc core-api)" bin/rails aeos:workflow_worker:provision \
  COMPANIES=software CORE_API_URL=https://aeos.example.com ENV_FILE=tmp/workflow-worker.env
```

Then on the runner, as `aeos-worker`, pull it over SSH (it is deleted on the server in the
same command and never shown on screen), and append the other settings:

```bash
cd /opt/aeos/services/workflow-worker
umask 077
ssh admin@aeos-server.example "docker exec <core-api container> sh -c 'cat tmp/workflow-worker.env && rm tmp/workflow-worker.env'" > .env.local
grep -v -E '^(AEOS_CORE_API_URL|AEOS_API_TOKEN)=' deploy/workflow-worker.env.example >> .env.local
$EDITOR .env.local                                # TEMPORAL_ADDRESS, provider keys, knobs
```

Keep the file at `services/workflow-worker/.env.local`: that path is on the list of files
Claude Code's sandboxed Bash may not read. An env file elsewhere (e.g. `/etc`) would be
readable by agent commands running as `aeos-worker`.

**Services.**

```bash
sudo cp /opt/aeos/services/workflow-worker/deploy/systemd/*.service /etc/systemd/system/
sudoedit /etc/systemd/system/aeos-workflow-worker.service   # paths, user, PATH
sudoedit /etc/systemd/system/aeos-temporal-tunnel.service   # server, key (separate host only)
sudo systemctl daemon-reload
sudo systemctl enable --now aeos-temporal-tunnel aeos-workflow-worker
journalctl -u aeos-workflow-worker -f
```

Tunnel key: `ssh-keygen -t ed25519 -N '' -f ~aeos-worker/.ssh/aeos_tunnel`, then on the
server add the public key to a dedicated account's `authorized_keys` as
`restrict,port-forwarding,permitopen="127.0.0.1:7233" ssh-ed25519 AAAA… aeos-worker-tunnel`
and record the server's host key in `~aeos-worker/.ssh/known_hosts`.

## Install (macOS, launchd)

As the owner (the user whose Claude Code login and Docker Desktop the worker uses):

```bash
git clone https://github.com/LoyGenics/aeos.git ~/aeos && cd ~/aeos && git checkout <release-commit>
pnpm install --frozen-lockfile
# token and .env.local exactly as above, in ~/aeos/services/workflow-worker
mkdir -p ~/Library/Logs/aeos ~/Library/LaunchAgents
for f in com.aeos.workflow-worker com.aeos.temporal-tunnel; do
  sed "s#/Users/OWNER#$HOME#g" ~/aeos/services/workflow-worker/deploy/launchd/$f.plist > ~/Library/LaunchAgents/$f.plist
done
# edit node's path (which node), the server and key in the tunnel plist, then:
plutil -lint ~/Library/LaunchAgents/com.aeos.*.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.aeos.temporal-tunnel.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.aeos.workflow-worker.plist
tail -f ~/Library/Logs/aeos/workflow-worker.log
```

Keep the Mac awake while it serves (System Settings → Energy, or `caffeinate -s`).

## Verify

Run from `services/workflow-worker` as the service user.

1. **Backends** (local commands only, no model call): `node --env-file=.env.local src/cli.ts
   probe-backends --out /tmp/backends.json` prints each CLI's availability and login state.
   Register the file on the server:
   `docker exec -i "$(svc core-api)" sh -c 'cat > tmp/backends.json' < /tmp/backends.json`
   then `docker exec "$(svc core-api)" bin/rails "aeos:execution_backends:register[tmp/backends.json]"`.
   The probe never marks a CLI `available`; that needs `--verified-run` after a completed
   supervised run (LOCAL_DEVELOPMENT.md).
2. **Token and URL**: `node --env-file=.env.local src/cli.ts scheduler --once` prints
   `{"fired": [], "failed": [], "errors": []}` (or fired occurrences). An `errors` entry
   with `403 Missing or invalid CSRF token` means the token is wrong, rotated or revoked.
3. **Service**: the log shows one line `[workflow-worker] polling aeos-software-work-orders
   on 127.0.0.1:7233/default; core-api https://…; … repositories <keys>; scheduler every 30000 ms`.
4. **Temporal sees it** (on the server):
   `docker exec "$(svc temporal-admin-tools)" temporal task-queue describe --task-queue aeos-software-work-orders`
   lists `workflow` and `activity` pollers with identity `<pid>@<runner host>` and a
   `LastAccessTime` of seconds. Entries of a stopped worker stay listed for some minutes
   with a growing time.
5. **Sandbox**: `docker run --rm --network none node:22-bookworm-slim node -e 'console.log(1)'`
   as the service user prints `1`.
6. **End to end** (a person decides, it spends provider quota): a supervised low-risk Work
   Order as in LOCAL_DEVELOPMENT.md, "Workflow worker, Temporal and Claude Code".

## Day-2 operations

- **Upgrade the worker** with the server release: wait until no run is in progress, stop
  the service, `git fetch && git checkout <release-commit> && pnpm install --frozen-lockfile`,
  start it. Stopping during a slice cancels the running activity at once (Temporal SDK
  `shutdownGraceTime` default 0, not overridden); after restart the workflow cancels the
  runs and fails the Work Order. Expected from the SDK option and `workflows.ts`; not reproduced.
- **Rotate the worker token** (before the 90-day expiry or after a leak). Provisioning
  revokes the old token immediately, so do it while no run is in progress:
  ```bash
  cd /opt/aeos/services/workflow-worker && umask 077
  # server: provision again with ENV_FILE as above, then on the runner:
  ssh admin@aeos-server.example "docker exec <core-api container> sh -c 'cat tmp/workflow-worker.env && rm tmp/workflow-worker.env'" > .env.local.rotated
  grep -v -E '^(#|AEOS_CORE_API_URL=|AEOS_API_TOKEN=)' .env.local >> .env.local.rotated
  mv .env.local.rotated .env.local
  sudo systemctl restart aeos-workflow-worker     # macOS: launchctl kickstart -k gui/$(id -u)/com.aeos.workflow-worker
  ```
- **Provider key or login compromised**: see OPERATIONS.md, "Recovery".

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `AEOS_API_TOKEN is required` at start | `.env.local` missing or not in the working directory |
| `403 Missing or invalid CSRF token` / `401` from core-api | Token rotated, revoked or expired: rotate |
| Temporal connection refused | Tunnel down (`systemctl status aeos-temporal-tunnel`) or wrong `TEMPORAL_ADDRESS` |
| Run fails with `CommandIsolationUnavailable` | Docker not reachable by the service user, or image missing |
| Engineer session fails on the Bash sandbox (Linux) | bubblewrap missing: install it, or `AEOS_CLAUDE_BASH_SANDBOX=remove` |
| UI request rejected "unknown repository" | Key not in `repositories.local.json` on this host |
