"""Prepare a fresh, offline, two-build mobile fixture outside the working tree."""
from pathlib import Path
import argparse
import shutil

HERE = Path(__file__).resolve().parent
MOBILE = HERE.parents[2] / "mobile"
APP_ID = "com.ridersync.performancefixture"


def prepare(before, dest):
    dest.mkdir(exist_ok=False)
    for name in ("pubspec.yaml", "pubspec.lock"):
        shutil.copyfile(MOBILE / name, dest / name)
    # This standalone release fixture has no integration_test runner. Including
    # its debug-only plugin in a release registrant breaks javac on some SDKs.
    pubspec = dest / "pubspec.yaml"
    pubspec.write_text(pubspec.read_text().replace("  integration_test:\n    sdk: flutter\n", ""))
    shutil.copytree(MOBILE / "assets", dest / "assets")
    android = dest / "android"
    shutil.copytree(MOBILE / "android", android,
                    ignore=shutil.ignore_patterns("build", ".gradle", ".kotlin", "local.properties",
                                                  "*.jks", "*.keystore", "key.properties", "src"))
    src = android / "app/src/main"
    shutil.copytree(MOBILE / "android/app/src/main/res", src / "res")
    build = android / "app/build.gradle.kts"
    build.write_text(build.read_text().replace("com.example.roadsync_mobile", APP_ID))
    kotlin = src / "kotlin" / Path(*APP_ID.split("."))
    kotlin.mkdir(parents=True)
    shutil.copyfile(HERE / "MainActivity.kt", kotlin / "MainActivity.kt")
    shutil.copyfile(HERE / "AndroidManifest.xml", src / "AndroidManifest.xml")
    for label, source in (("before", before), ("after", MOBILE)):
        target = dest / "lib" / label
        shutil.copytree(source / "lib", target)
        widget = target / "widgets/ride_map.dart"
        text = widget.read_text()
        if text.count("TileLayer(") != 1 or "urlTemplate:" not in text:
            raise ValueError("Review map tile injection before measuring")
        widget.write_text("import '../../replay_tiles.dart';\n" + text.replace(
            "TileLayer(", "TileLayer(tileProvider: OfflineTiles(),"))
    for name in ("main.dart", "replay_tiles.dart"):
        shutil.copyfile(HERE / name, dest / "lib" / name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before_mobile", type=Path)
    parser.add_argument("new_directory", type=Path)
    args = parser.parse_args()
    prepare(args.before_mobile, args.new_directory)
