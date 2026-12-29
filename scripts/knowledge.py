"""Search and validate the RiderSync Markdown knowledge base using local files."""

import argparse
from pathlib import Path
import re
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[1]
LINK = re.compile(r"\[[^\]\n]+\]\(([^)\s]+)\)")
EVIDENCE = re.compile(r"- \[[^\]\n]+\]\(([^)\s]+)\) `([^`\n]+)`")
TITLE = re.compile(r"^# (.+)$", re.MULTILINE)
TAGS = re.compile(r"^tags: \[(.+)\]$", re.MULTILINE)
STOP_WORDS = set("a an and are as at by do does for from how i in is it of on or the to why with".split())


def words(value):
    return set(re.findall(r"[\w]+", value.casefold())) - STOP_WORDS


def notes(root):
    vault = root / "docs/knowledge"
    if vault.resolve() != vault or not vault.is_dir():
        raise ValueError("docs/knowledge must be a directory in the repository")
    result = {}
    for path in sorted(vault.glob("*.md")):
        if path.is_symlink():
            raise ValueError(f"unexpected note symlink: {path.name}")
        result[path] = path.read_text(encoding="utf-8")
    return result


def search(root, query):
    requested = words(query)
    ranked = []
    for path, content in notes(root).items():
        if path.name == "Home.md":
            continue
        title = TITLE.search(content)
        tags = TAGS.search(content)
        heading = title[1] if title else path.stem
        paragraphs = [line for line in content.split("## Evidence")[0].splitlines()
                      if line and not line.startswith(("#", "---", "tags:"))]
        hits = [len(requested & words(line)) for line in paragraphs]
        body_hits = len(requested & words(" ".join(paragraphs)))
        score = (4 * len(requested & words(heading))
                 + 3 * len(requested & words(tags[1] if tags else "")) + body_hits)
        if score:
            preview = paragraphs[hits.index(max(hits))] if hits else ""
            ranked.append((-score, heading, path.relative_to(root), preview[:180]))
    return sorted(ranked)


def check(root):
    pages = notes(root)
    home = root / "docs/knowledge/Home.md"
    errors = []
    indexed = set()
    tracked = set(subprocess.check_output(
        ["git", "-C", str(root), "ls-files", "-z"]
    ).decode().split("\0"))
    anchors = 0
    for path, content in pages.items():
        targets = {}
        for link in LINK.findall(content):
            target = (path.parent / link).resolve()
            if Path(link).is_absolute() or not target.is_relative_to(root) or not target.is_file():
                errors.append(f"{path.name}: invalid repository link {link}")
                continue
            targets[link] = target
        if path == home:
            indexed.update(targets.values())
            continue
        if not TITLE.search(content) or not TAGS.search(content):
            errors.append(f"{path.name}: missing title or search tags")
        section = content.partition("\n## Evidence\n")[2].strip()
        if not section:
            errors.append(f"{path.name}: missing evidence")
        for line in section.splitlines():
            if not line.strip():
                continue
            match = EVIDENCE.fullmatch(line)
            if not match:
                errors.append(f"{path.name}: expected an evidence link followed by a literal in backticks")
                continue
            link, marker = match.groups()
            target = targets.get(link)
            if target is None:
                continue
            if target.relative_to(root).as_posix() not in tracked or target in pages:
                errors.append(f"{path.name}: evidence must cite tracked source outside the vault: {link}")
            elif marker not in target.read_text(encoding="utf-8"):
                errors.append(f"{path.name}: source marker missing from {link}: {marker}")
            else:
                anchors += 1
    if home not in pages:
        errors.append("Home.md is missing")
    for missing in sorted(pages.keys() - indexed - {home}):
        errors.append(f"Home.md: missing topic link to {missing.name}")
    return len(pages), anchors, errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("search", help="rank matching topics").add_argument("query", nargs="+")
    commands.add_parser("check", help="verify index, links and evidence markers")
    args = parser.parse_args()
    if args.command == "search":
        results = search(ROOT, " ".join(args.query))
        for _, heading, path, preview in results[:5]:
            print(f"{heading}  [{path}]\n  {preview}")
        if not results:
            print("No topic matched. Browse docs/knowledge/Home.md.")
        return 0
    count, anchors, errors = check(ROOT)
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1
    print(f"Checked {count} notes and {anchors} source markers.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
