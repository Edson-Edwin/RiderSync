"""Validate Flutter endpoints and install optional Firebase resources before signing Runner."""
import base64
import ipaddress
import os
from pathlib import Path
import plistlib
import re
import shutil
import sys
from urllib.parse import urlsplit

FIREBASE = "GoogleService-Info.plist"
PUSH_ENTITLEMENTS = "Runner/Push.entitlements"


def validate_endpoint(value, *, origin=False, production=False):
    parsed = urlsplit(value)
    host = (parsed.hostname or "").rstrip(".").lower()
    if (parsed.scheme != "https" or not host or "@" in parsed.netloc
            or re.search(r"[\s\\?#]", value) or parsed.port == 0
            or (origin and parsed.path not in ("", "/"))):
        raise ValueError("Provide an HTTPS gateway and an HTTPS public web origin without credentials.")
    if production and re.search(r"(?:^|[.-])(dev|development|qa|sandbox|staging|preview|test)(?:[.-]|$)", host):
        raise ValueError("Use the production endpoint for the production bundle ID.")
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        if (not re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*", host)
                or host.split(".")[-1] in {"localhost", "local", "internal", "invalid", "example", "test"}
                or re.search(r"(?:^|\.)example\.(com|net|org)$", host)):
            raise ValueError("Use a configured public endpoint instead of a development hostname.")
    else:
        if not address.is_global or address.is_multicast:
            raise ValueError("Use a public endpoint instead of a development address.")


def release_defines(encoded, *, production=False):
    defines = {}
    for item in filter(None, encoded.split(",")):
        name, separator, value = base64.b64decode(item, validate=True).decode().partition("=")
        if separator:
            if name in ("API_BASE_URL", "PUBLIC_WEB_ORIGIN") and name in defines:
                raise ValueError("Duplicate release endpoint in DART_DEFINES.")
            defines[name] = value
    validate_endpoint(defines.get("API_BASE_URL", ""), production=production)
    validate_endpoint(defines.get("PUBLIC_WEB_ORIGIN", ""), origin=True, production=production)


def read_plist(path):
    with path.open("rb") as source:
        value = plistlib.load(source)
    if not isinstance(value, dict):
        raise ValueError(f"Expected a property list dictionary in {path.name}.")
    return value


def firebase_config(path, bundle):
    config = read_plist(path)
    if (config.get("BUNDLE_ID") != bundle or any(not config.get(key)
            for key in ("GOOGLE_APP_ID", "GCM_SENDER_ID", "PROJECT_ID", "API_KEY"))):
        raise ValueError("Supply the Firebase iOS configuration registered for this bundle ID.")
    return config


def prepare(env):
    if env.get("PLATFORM_NAME") == "iphoneos" and env["CONFIGURATION"] in ("Release", "Profile"):
        production = not env.get("PRODUCT_BUNDLE_IDENTIFIER", "").endswith(".qa")
        release_defines(env.get("DART_DEFINES", ""), production=production)
    app = Path(env["TARGET_BUILD_DIR"]) / env["UNLOCALIZED_RESOURCES_FOLDER_PATH"]
    destination = app / FIREBASE
    source = env.get("RIDERSYNC_FIREBASE_PLIST")
    push = env.get("CODE_SIGN_ENTITLEMENTS", "") == PUSH_ENTITLEMENTS
    if bool(source) != push:
        raise ValueError("Enable the Firebase configuration and push entitlement together.")
    if source:
        firebase_config(Path(source), env["PRODUCT_BUNDLE_IDENTIFIER"])
        if env.get("RIDERSYNC_APS_ENVIRONMENT") not in {"development", "production"}:
            raise ValueError("Choose the APNs environment for this provisioning profile.")
        app.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, destination)
    else:
        destination.unlink(missing_ok=True)


if __name__ == "__main__":
    try:
        prepare(os.environ)
    except (OSError, ValueError, KeyError, plistlib.InvalidFileException) as error:
        sys.exit(f"RiderSync build resources: {error}")
