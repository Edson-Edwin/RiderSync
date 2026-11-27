import base64
from datetime import datetime
import json
from pathlib import Path
import plistlib
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch

IOS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(IOS.parent / "tool"))
import ios_archive as archive
import prepare_resources as resources


def encoded(**values):
    return ",".join(base64.b64encode(f"{key}={value}".encode()).decode() for key, value in values.items())


class ReleaseSettingsTests(unittest.TestCase):
    def test_public_endpoints_and_reserved_destinations(self):
        resources.validate_endpoint("https://api.ridersync.io/api/v1")
        resources.validate_endpoint("https://www.ridersync.io:8443", origin=True)
        for candidate in ["", "https://localhost", "http://ride.io", "https://0.0.0.0",
                          "https://127.0.0.1", "https://[::1]", "https://[::ffff:10.10.10.1]",
                          "https://api.example.com", "https://ride.invalid", "https://ride.local",
                          "https://10.0.2.2", "https://auth@ride.io", "https://ride.io?",
                          "https://ride.io#", "https://ride.io:99999", "https://ride.io\\@abc.io"]:
            with self.subTest(candidate=candidate), self.assertRaises(ValueError):
                resources.validate_endpoint(candidate)
        with self.assertRaises(ValueError):
            resources.validate_endpoint("https://qa.gateway.ridersync.io", production=True)
        resources.validate_endpoint("https://qa.gateway.ridersync.io")
        with self.assertRaises(ValueError):
            resources.validate_endpoint("https://ride.io/path", origin=True)

    def test_release_defines_must_contain_both_routes_and_no_duplicate(self):
        good = encoded(API_BASE_URL="https://gateway.ridersync.io", PUBLIC_WEB_ORIGIN="https://www.ridersync.io")
        resources.release_defines(good)
        for bad in ["", encoded(API_BASE_URL="https://gateway.ridersync.io"), good + "," + good, "%%%%"]:
            with self.subTest(value=bad), self.assertRaises(ValueError):
                resources.release_defines(bad)

    def test_qa_and_production_get_distinct_bundle_ids(self):
        self.assertEqual("io.ridersync.mobile.qa", archive.bundle_for(archive.DEFAULT_BUNDLE, "qa"))
        self.assertEqual("io.ridersync.mobile", archive.bundle_for(archive.DEFAULT_BUNDLE, "production"))
        for base in ["com.example.roadsyncMobile", "io.ridersync.mobile.qa", "bad/id"]:
            with self.assertRaises(ValueError):
                archive.bundle_for(base, "qa")

    def test_signed_device_build_fails_before_packaging_missing_endpoints(self):
        for config in ["Release", "Profile"]:
            with self.assertRaises(ValueError):
                resources.prepare({"PLATFORM_NAME": "iphoneos", "CONFIGURATION": config})

    def test_optional_firebase_is_bundle_scoped_and_stale_copy_removed(self):
        with tempfile.TemporaryDirectory() as work:
            root = Path(work)
            bundle = "io.ridersync.mobile.qa"
            source = root / "qa.plist"
            source.write_bytes(plistlib.dumps({"BUNDLE_ID": bundle, "PROJECT_ID": "fixture",
                "GCM_SENDER_ID": "123", "GOOGLE_APP_ID": "1:123:ios:123", "API_KEY": "fixture"}))
            env = {"PLATFORM_NAME": "iphonesimulator", "CONFIGURATION": "Debug",
                   "TARGET_BUILD_DIR": work, "UNLOCALIZED_RESOURCES_FOLDER_PATH": "Runner.app",
                   "PRODUCT_BUNDLE_IDENTIFIER": bundle, "RIDERSYNC_APS_ENVIRONMENT": "development",
                   "RIDERSYNC_FIREBASE_PLIST": str(source), "CODE_SIGN_ENTITLEMENTS": resources.PUSH_ENTITLEMENTS}
            resources.prepare(env)
            packaged = root / "Runner.app" / resources.FIREBASE
            self.assertEqual(source.read_bytes(), packaged.read_bytes())
            for changes in [{"PRODUCT_BUNDLE_IDENTIFIER": "other"}, {"CODE_SIGN_ENTITLEMENTS": ""},
                            {"RIDERSYNC_FIREBASE_PLIST": ""}, {"RIDERSYNC_APS_ENVIRONMENT": ""}]:
                with self.assertRaises(ValueError):
                    resources.prepare(dict(env, **changes))
            resources.prepare(dict(env, RIDERSYNC_FIREBASE_PLIST="", CODE_SIGN_ENTITLEMENTS=""))
            self.assertFalse(packaged.exists())

    def test_export_checks_distribution_entitlements_and_identity(self):
        with tempfile.TemporaryDirectory() as work:
            app = Path(work)
            bundle = "io.ridersync.mobile"
            team = "AAAAAAAAAA"
            (app / "Info.plist").write_bytes(plistlib.dumps({"CFBundleIdentifier": bundle, "CFBundleVersion": "2", "CFBundleExecutable": "Runner"}))
            (app / "Runner").write_bytes(b"foreground-only fixture")
            entitlements = {"application-identifier": team + "." + bundle, "com.apple.developer.team-identifier": team}
            with patch.object(archive, "run"), patch("subprocess.check_output") as signature:
                signature.return_value = plistlib.dumps(entitlements)
                archive.verify_distribution(app, bundle, "2", team, None)
                for change in [{"aps-environment": "production"}, {"get-task-allow": True},
                               {"com.apple.developer.team-identifier": "other"}, {"application-identifier": "wrong"}]:
                    signature.return_value = plistlib.dumps(dict(entitlements, **change))
                    with self.assertRaises(ValueError):
                        archive.verify_distribution(app, bundle, "2", team, None)

    def test_profile_must_authorize_this_app_for_distribution(self):
        team = "AAAAAAAAAA"
        bundle = "io.ridersync.mobile"
        profile = {"UUID": "fixture", "TeamIdentifier": [team], "ExpirationDate": datetime(2099, 1, 1),
                   "Entitlements": {"application-identifier": team + "." + bundle,
                                    "aps-environment": "production"}}
        with patch("subprocess.check_output") as cms:
            cms.return_value = plistlib.dumps(profile)
            self.assertEqual("fixture", archive.distribution_profile(Path("."), bundle, team, True)["uuid"])
            for overrides in [{"TeamIdentifier": ["other"]}, {"ProvisionedDevices": ["fixture"]},
                              {"ProvisionsAllDevices": True}, {"ExpirationDate": datetime(2000, 1, 1)},
                              {"Entitlements": {"application-identifier": team + "." + bundle}}]:
                cms.return_value = plistlib.dumps(dict(profile, **overrides))
                with self.assertRaises(ValueError):
                    archive.distribution_profile(Path("."), bundle, team, True)

    def test_flutter_symbols_are_collected_and_checked_against_export(self):
        with tempfile.TemporaryDirectory() as work:
            root = Path(work)
            bundle = root / "Runner.app"
            candidate = root / "Runner.xcarchive"
            products = root / "products"
            for component in [bundle, bundle / "Frameworks/App.framework", bundle / "Frameworks/Flutter.framework"]:
                component.mkdir(parents=True)
                (component / "Info.plist").write_bytes(plistlib.dumps({"CFBundleExecutable": component.stem}))
                (component / component.stem).write_text(component.stem)
            for parent, name, binary in [(candidate / "dSYMs", "Runner.app.dSYM", "Runner"),
                                         (products, "App.framework.dSYM", "App")]:
                folder = parent / name / "Contents/Resources/DWARF"
                folder.mkdir(parents=True)
                (folder / binary).write_text(binary)
            with patch.object(archive, "uuids", side_effect=lambda path: {(path.read_text(), "arm64")}):
                self.assertEqual({"Runner.app", "App.framework"}, set(archive.archive_uuids(bundle, candidate, products)))
                (bundle / "Frameworks/App.framework/App").write_text("different build")
                with self.assertRaisesRegex(ValueError, "dSYM"):
                    archive.archive_uuids(bundle, candidate, products)

    def test_asset_catalog_matches_universal_icon_and_launch_dimensions(self):
        assets = IOS / "Runner/Assets.xcassets"
        for catalog in ["AppIcon.appiconset", "LaunchImage.imageset"]:
            directory = assets / catalog
            for slot in json.loads((directory / "Contents.json").read_text())["images"]:
                data = (directory / slot["filename"]).read_bytes()
                width, height = struct.unpack(">II", data[16:24])
                points = float(slot.get("size", "144x144").split("x")[0])
                self.assertEqual((points * int(slot["scale"][0]),) * 2, (width, height))
                if catalog == "AppIcon.appiconset":
                    self.assertEqual(2, data[25], "App Store icons must have no alpha channel")


if __name__ == "__main__":
    unittest.main()
