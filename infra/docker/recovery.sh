#!/bin/sh
# Run from any directory. Never print resolved Compose configuration.
set -eu
cd "$(dirname "$0")/../.."
compose() {
    docker compose --env-file .env.runtime -f infra/docker/compose.recovery.yml "$@"
}
case "${1:-preflight}" in
    build)
        # Build from a clean checkout; never include local secrets in context.
        test -z "$(git status --porcelain --untracked-files=normal)" || {
            echo "Build requires a clean checkout" >&2; exit 1;
        }
        sha=$(git rev-parse HEAD)
        git archive HEAD | docker build -f infra/docker/api.Dockerfile -t "photointel-recovery:$sha" -
        printf 'Built image: photointel-recovery:%s\n' "$sha"
        ;;
    preflight)
        test -f .env.runtime || { echo "Missing .env.runtime" >&2; exit 1; }
        test "$(stat -c %a .env.runtime)" = 600 || {
            echo ".env.runtime must have mode 0600" >&2; exit 1;
        }
        compose config --quiet >/dev/null 2>&1 || {
            echo "Invalid recovery Compose configuration" >&2; exit 1;
        }
        # Validate settings in an isolated one-shot container, without starting dependent services.
        compose run --rm --no-deps --entrypoint python api -c '
from photointel.config import Settings
try:
    s = Settings(_env_file=None)
    assert s.execution_platform == "vps"
    assert s.app_env == "production"
    assert s.auth_mode == "cloudflare"
    assert s.storage_backend == "r2"
    assert s.database_require_tls
    assert not s.icloud_enabled and not s.gpu_enabled
    assert not s.auto_delete_enabled and not s.auto_preview_repair_enabled
except Exception:
    raise SystemExit("Recovery settings validation failed") from None
print("Recovery settings valid")
' 
        ;;
    status)
        compose ps
        ;;
    *)
        echo "Usage: sh infra/docker/recovery.sh [build|preflight|status]" >&2
        exit 2
        ;;
esac
