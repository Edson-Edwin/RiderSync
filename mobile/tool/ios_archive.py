#!/usr/bin/env python3
"""Prepare Runner resources during Xcode builds, or archive and export locally on macOS."""
import argparse
import base64
from datetime import datetime, timezone
import fcntl
from fnmatch import fnmatchcase
import hashlib
import ipaddress
import json
import mmap
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile
from urllib.parse import urlsplit

MOBILE = Path(__file__).resolve().parents[1]
IOS = MOBILE / "ios"
FIREBASE = "GoogleService-Info.plist"
PUSH_ENTITLEMENTS = "Runner/Push.entitlements"
DEFAULT_BUNDLE = "io.ridersync.mobile"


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
        return plistlib.load(source)


def firebase_config(path, bundle):
    config = read_plist(path)
    if (config.get("BUNDLE_ID") != bundle or any(not config.get(key)
            for key in ("GOOGLE_APP_ID", "GCM_SENDER_ID", "PROJECT_ID", "API_KEY"))):
        raise ValueError("Supply the Firebase iOS configuration registered for this bundle ID.")
    return config


def prepare(env):
    if env.get("PLATFORM_NAME") == "iphoneos" and env["CONFIGURATION"] in ("Release", "Profile"):
        release_defines(env.get("DART_DEFINES", ""), production=not env.get("PRODUCT_BUNDLE_IDENTIFIER", "").endswith(".qa"))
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


def bundle_for(base, environment):
    if (not re.fullmatch(r"(?:[A-Za-z][A-Za-z0-9-]*\.)+[A-Za-z][A-Za-z0-9-]*", base)
            or base.startswith("com.example.") or base.endswith(".qa")):
        raise ValueError("Supply the registered production bundle ID as the base identifier.")
    return base if environment == "production" else base + ".qa"


def output(*command):
    return subprocess.check_output(command, cwd=MOBILE, text=True).strip()


def run(*command):
    subprocess.run(command, cwd=MOBILE, check=True)


def verify_distribution(app, bundle, build_number, team, firebase):
    info = read_plist(app / "Info.plist")
    if info["CFBundleIdentifier"] != bundle or info["CFBundleVersion"] != build_number:
        raise ValueError("The exported bundle ID or build number differs from the request.")
    run("codesign", "--verify", "--strict", app)
    entitlements = plistlib.loads(subprocess.check_output(
        ["codesign", "-d", "--entitlements", "-", app], stderr=subprocess.DEVNULL))
    if (entitlements.get("com.apple.developer.team-identifier") != team
            or entitlements.get("application-identifier", "").partition(".")[2] != bundle
            or entitlements.get("get-task-allow", False)
            or entitlements.get("aps-environment") != ("production" if firebase else None)):
        raise ValueError("The exported signing identity or capabilities differ from the request.")
    packaged = app / FIREBASE
    if firebase:
        if firebase_config(packaged, bundle) != firebase_config(firebase, bundle):
            raise ValueError("The exported Firebase configuration differs from the supplied file.")
    elif packaged.exists():
        raise ValueError("Unexpected Firebase configuration in the exported app.")
    for framework in [app, *(app / "Frameworks").glob("*.framework")]:
        executable = framework / read_plist(framework / "Info.plist")["CFBundleExecutable"]
        with executable.open("rb") as file, mmap.mmap(file.fileno(), 0, access=mmap.ACCESS_READ) as code:
            if code.find(b"containsLocationAlwaysDescription\0") >= 0:
                raise ValueError("The archive includes the geolocator background permission branch.")
    return info


def distribution_profile(app, bundle, team, push):
    profile = plistlib.loads(subprocess.check_output(
        ["security", "cms", "-D", "-i", app / "embedded.mobileprovision"]))
    permissions = profile["Entitlements"]
    identifier = permissions.get("application-identifier", "").partition(".")[2]
    expiry = profile["ExpirationDate"].replace(tzinfo=timezone.utc)
    if (not identifier or not fnmatchcase(bundle, identifier)
            or team not in profile.get("TeamIdentifier", [])
            or expiry <= datetime.now(timezone.utc) or profile.get("ProvisionedDevices")
            or profile.get("ProvisionsAllDevices") or permissions.get("get-task-allow")
            or (push and permissions.get("aps-environment") != "production")):
        raise ValueError("An unexpired App Store distribution profile must authorize this app and its capabilities.")
    return {"uuid": profile["UUID"], "expires": expiry.isoformat()}


def uuids(path):
    result = set(re.findall(r"^UUID: (\S+) \(([^)]+)\)", output("xcrun", "dwarfdump", "--uuid", path),
                            flags=re.MULTILINE))
    if not result:
        raise ValueError(f"Missing Mach-O UUIDs in {path.name}.")
    return result


def archive_uuids(app, archive, products):
    symbols = archive / "dSYMs"
    verified = {}
    for component in (app, app / "Frameworks/App.framework", app / "Frameworks/Flutter.framework"):
        binary = read_plist(component / "Info.plist")["CFBundleExecutable"]
        dsym = symbols / (component.name + ".dSYM")
        # Flutter emits App.framework symbols beside its build products. Include them if
        # Xcode did not collect the script-generated dSYM in the archive automatically.
        if not dsym.is_dir() and (products / dsym.name).is_dir():
            shutil.copytree(products / dsym.name, dsym, symlinks=True)
        if not dsym.is_dir() and component.name == "Flutter.framework":
            continue
        identifiers = uuids(component / binary)
        if identifiers != uuids(dsym / "Contents/Resources/DWARF" / binary):
            raise ValueError(f"The dSYM does not match {component.name}.")
        verified[component.name] = sorted(identifiers)
    return verified


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for block in iter(lambda: file.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def build(args):
    bundle = bundle_for(args.bundle_id, args.environment)
    validate_endpoint(args.api_base_url, production=args.environment == "production")
    validate_endpoint(args.public_web_origin, origin=True, production=args.environment == "production")
    if not re.fullmatch(r"[A-Z0-9]{10}", args.team_id):
        raise ValueError("Supply the 10-character Apple Developer Team ID.")
    if not re.fullmatch(r"[1-9][0-9]*", args.build_number):
        raise ValueError("Supply a positive, monotonically increasing build number.")
    firebase = args.firebase_plist.resolve() if args.firebase_plist else None
    if firebase:
        firebase_config(firebase, bundle)
    if sys.platform != "darwin":
        raise ValueError("Archiving requires macOS, Xcode, and installed signing assets.")
    xcode = output("xcodebuild", "-version")
    sdk = output("xcrun", "--sdk", "iphoneos", "--show-sdk-version")
    flutter = json.loads(output("flutter", "--version", "--machine"))
    revision = re.search(r'revision: "([0-9a-f]{40})"', (MOBILE / ".metadata").read_text()).group(1)
    pods = output("pod", "--version")
    if ("Xcode 26.6\nBuild version 17F113" != xcode or flutter["frameworkRevision"] != revision
            or pods != "1.16.2" or sdk.split(".")[0] != "26"):
        raise ValueError("Select the pinned Flutter revision, Xcode 26.6 (17F113), iOS 26 SDK and CocoaPods 1.16.2.")

    parent = MOBILE / "build/ios"
    parent.mkdir(parents=True, exist_ok=True)
    # Flutter writes shared Generated.xcconfig even when archive destinations differ.
    with (parent / ".archive.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise ValueError("Another iOS archive is using this checkout.") from None
        export_candidate(args, parent, bundle, firebase, revision, xcode, sdk, pods)


def export_candidate(args, parent, bundle, firebase, revision, xcode, sdk, pods):
    source_revision = output("git", "rev-parse", "HEAD")
    dirty_before_build = bool(output("git", "status", "--porcelain", "--", "."))
    locks = [MOBILE / "pubspec.lock", IOS / "Podfile.lock",
             IOS / "Runner.xcworkspace/xcshareddata/swiftpm/Package.resolved"]
    previous_locks = {lock: lock.read_bytes() for lock in locks if lock.is_file()}
    derived = parent / "archive-derived-data"
    products = derived / "Build/Intermediates.noindex/ArchiveIntermediates/Runner/BuildProductsPath/Release-iphoneos"
    candidate = parent / f"{args.environment}-{args.build_number}"
    if candidate.exists():
        raise ValueError(f"Candidate already exists at {candidate}.")
    with tempfile.TemporaryDirectory(dir=parent) as temporary:
        staging = Path(temporary)
        archive = staging / "Runner.xcarchive"
        export = staging / "export"
        display_name = "RiderSync QA" if args.environment == "qa" else "RiderSync"
        settings = [f"RIDERSYNC_DISPLAY_NAME={display_name}", f"DEVELOPMENT_TEAM={args.team_id}", f"RIDERSYNC_BUNDLE_ID={bundle}",
                    f"RIDERSYNC_FIREBASE_PLIST={firebase or ''}",
                    f"RIDERSYNC_ENTITLEMENTS={PUSH_ENTITLEMENTS if firebase else ''}",
                    "RIDERSYNC_APS_ENVIRONMENT=production",
                    "OTHER_CFLAGS=$(inherited) -DBYPASS_PERMISSION_LOCATION_ALWAYS=1"]
        run("flutter", "pub", "get", "--enforce-lockfile")
        run("flutter", "build", "ios", "--release", "--config-only", "--no-codesign", "--no-pub",
            f"--build-number={args.build_number}", f"--dart-define=API_BASE_URL={args.api_base_url}",
            f"--dart-define=PUBLIC_WEB_ORIGIN={args.public_web_origin}")
        package_policy = ["-onlyUsePackageVersionsFromResolvedFile"] if locks[-1] in previous_locks else []
        run("xcodebuild", "-workspace", IOS / "Runner.xcworkspace", "-scheme", "Runner",
            "-derivedDataPath", derived, *package_policy,
            "-destination", "generic/platform=iOS", "-configuration", "Release", "-archivePath",
            archive, *settings, "archive")
        export_options = staging / "ExportOptions.plist"
        export_options.write_bytes(plistlib.dumps({"method": "app-store-connect", "destination": "export",
            "teamID": args.team_id, "signingStyle": "automatic", "manageAppVersionAndBuildNumber": False}))
        run("xcodebuild", "-exportArchive", "-archivePath", archive, "-exportPath", export,
            "-exportOptionsPlist", export_options)
        ipas = list(export.glob("*.ipa"))
        if len(ipas) != 1:
            raise ValueError("Expected one exported IPA.")
        with tempfile.TemporaryDirectory(dir=staging) as extracted:
            run("ditto", "-x", "-k", ipas[0], extracted)
            apps = list((Path(extracted) / "Payload").glob("*.app"))
            if len(apps) != 1:
                raise ValueError("Expected one main application in the exported IPA.")
            info = verify_distribution(apps[0], bundle, args.build_number, args.team_id, firebase)
            profile = distribution_profile(apps[0], bundle, args.team_id, bool(firebase))
            identifiers = archive_uuids(apps[0], archive, products)
        for lock, previous in previous_locks.items():
            if lock.read_bytes() != previous:
                raise ValueError(f"Dependency resolution changed {lock.name}. Review and commit the new lock.")
        for lock in locks:
            shutil.copyfile(lock, staging / lock.name)
        report = {"revision": source_revision, "mobile_worktree_dirty_before_build": dirty_before_build,
                  "generated_locks": [p.name for p in locks if p not in previous_locks],
                  "environment": args.environment,
                  "bundle_id": bundle, "provisioning": profile, "version": info["CFBundleShortVersionString"],
                  "build": args.build_number, "xcode": xcode, "ios_sdk": sdk,
                  "flutter_revision": revision, "cocoapods": pods, "push": bool(firebase),
                  "symbol_uuids": identifiers, "ipa_sha256": sha256(ipas[0]),
                  "api_base_url": args.api_base_url, "public_web_origin": args.public_web_origin}
        (staging / "release.json").write_text(json.dumps(report, indent=2) + "\n")
        staging.rename(candidate)
    print(f"Verified archive, dSYM, IPA, dependency locks and release report: {candidate}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("prepare", help="Xcode Runner resource build phase")
    archive = sub.add_parser("build", help="Create and inspect a locally signed App Store export")
    archive.add_argument("--environment", choices=["qa", "production"], required=True)
    for name in ("team-id", "api-base-url", "public-web-origin", "build-number"):
        archive.add_argument("--" + name, required=True)
    archive.add_argument("--bundle-id", default=DEFAULT_BUNDLE, help="Registered production bundle ID (QA adds .qa)")
    archive.add_argument("--firebase-plist", type=Path, help="External Firebase plist for the selected environment")
    args = parser.parse_args()
    try:
        if args.command == "prepare":
            prepare(os.environ)
        else:
            build(args)
    except (OSError, ValueError, KeyError, plistlib.InvalidFileException, subprocess.CalledProcessError) as error:
        parser.exit(1, f"iOS build configuration: {error}\n")


if __name__ == "__main__":
    main()
