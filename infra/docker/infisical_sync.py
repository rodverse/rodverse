"""Fetch recovery secrets without exposing credentials or restarting services."""
import os
import re
import stat
import tempfile
from pathlib import Path

import httpx
from dotenv import dotenv_values

REQUIRED = set("""ACCESS_ALLOWED_EMAILS ACCESS_AUDIENCE ACCESS_TEAM_DOMAIN API_ORIGIN APP_DATABASE_URL APP_ENV AUTH_MODE AUTO_DELETE_ENABLED AUTO_PREVIEW_REPAIR_ENABLED APPLE_BULK_WRITE_ENABLED APPLE_NATIVE_WRITE_ENABLED BRIDGE_ENROLLMENT_SECRET BRIDGE_TOKEN_PEPPER DATABASE_MAX_OVERFLOW DATABASE_POOL_SIZE DATABASE_REQUIRE_TLS EXECUTION_PLATFORM FCM_JOB_EVENTS_ENABLED FRONTEND_ORIGIN GCP_JOB_DISPATCH_ENABLED GPU_ENABLED ICLOUD_ENABLED ICLOUD_SESSION_BACKEND ICLOUD_SESSION_KEY ICLOUD_SESSION_KEY_ID PHOTOINTEL_IMAGE PHOTOINTEL_RECOVERY_PORT STORAGE_ACCESS_KEY STORAGE_BACKEND STORAGE_BUCKET STORAGE_ENDPOINT STORAGE_REGION STORAGE_SECRET_KEY TELEGRAM_JOB_EVENTS_ENABLED VERIFICATION_GATES_ENFORCED""".split())
FIXED = dict(APP_ENV="production", AUTH_MODE="cloudflare", EXECUTION_PLATFORM="vps", STORAGE_BACKEND="r2", DATABASE_REQUIRE_TLS="true", VERIFICATION_GATES_ENFORCED="true")
DISABLED = """AUTO_DELETE_ENABLED AUTO_PREVIEW_REPAIR_ENABLED APPLE_BULK_WRITE_ENABLED APPLE_NATIVE_WRITE_ENABLED FCM_JOB_EVENTS_ENABLED GCP_JOB_DISPATCH_ENABLED GPU_ENABLED ICLOUD_ENABLED TELEGRAM_JOB_EVENTS_ENABLED""".split()


def validate(values):
    if set(values) != REQUIRED or any(not isinstance(v, str) or not v for v in values.values()):
        raise ValueError("Invalid recovery secret contract")
    if any(values[k] != v for k, v in FIXED.items()):
        raise ValueError("Unsafe recovery configuration")
    if any(values[k] != "false" for k in DISABLED):
        raise ValueError("Recovery feature must remain disabled")
    if any(not re.fullmatch(r"[A-Z_][A-Z0-9_]*", k) for k in values):
        raise ValueError("Invalid key")
    if any(any(c in v for c in ("\n", "\r", "\x00", "'", "\\")) for v in values.values()):
        raise ValueError("Unsupported dotenv character")
    if not re.fullmatch(r"photointel-recovery:[a-f0-9]{40}", values["PHOTOINTEL_IMAGE"]):
        raise ValueError("Expected immutable recovery image")
    if values["PHOTOINTEL_RECOVERY_PORT"] != "18081":
        raise ValueError("Unexpected recovery port")


def persist(values, target):
    validate(values)
    fd, name = tempfile.mkstemp(dir=target.parent, prefix=".runtime-")
    try:
        with os.fdopen(fd, "w") as stream:
            for key, value in sorted(values.items()):
                stream.write(f"{key}='{value}'\n")
            stream.flush()
            os.fsync(stream.fileno())
        if dict(dotenv_values(name, interpolate=False)) != values:
            raise ValueError("Dotenv roundtrip mismatch")
        os.replace(name, target)
    finally:
        Path(name).unlink(missing_ok=True)


def main():
    identity_path = Path(os.environ.get("PHOTOINTEL_IDENTITY_FILE", "/identity.env"))
    if stat.S_IMODE(identity_path.stat().st_mode) != 0o600:
        raise ValueError("Identity file must have mode 0600")
    identity = dotenv_values(identity_path, interpolate=False)
    if identity["INFISICAL_DOMAIN"].rstrip("/") != "http://127.0.0.1:8093":
        raise ValueError("Expected local Infisical endpoint")
    with httpx.Client(base_url="http://127.0.0.1:8093", timeout=30, trust_env=False) as client:
        response = client.post("/api/v1/auth/universal-auth/login", json={
            "clientId": identity["INFISICAL_CLIENT_ID"],
            "clientSecret": identity["INFISICAL_CLIENT_SECRET"],
        })
        response.raise_for_status()
        client.headers["Authorization"] = "Bearer " + response.json()["accessToken"]
        response = client.get("/api/v3/secrets/raw", params={
            "workspaceId": identity["INFISICAL_PROJECT_ID"],
            "environment": "recovery",
            "secretPath": "/",
            "expandSecretReferences": "false",
            "include_imports": "false",
        })
        response.raise_for_status()
        items = response.json()["secrets"]
        values = {item["secretKey"]: item["secretValue"] for item in items}
        if len(values) != len(items):
            raise ValueError("Duplicate secrets")
    persist(values, Path(os.environ.get("PHOTOINTEL_RUNTIME_FILE", "/runtime/.env.runtime")))
    print(f"PASS: {len(values)} recovery secrets provisioned")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        raise SystemExit("FAIL: recovery secret provisioning aborted") from None
