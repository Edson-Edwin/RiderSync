"""Report actual Surefire skips. The database-backed CI lane requires complete coverage."""
from pathlib import Path
import os
import sys
from xml.etree import ElementTree


def main(directory):
    files = sorted(Path(directory).glob('TEST-*.xml'))
    total = 0
    skipped = []
    for file in files:
        for case in ElementTree.parse(file).iter('testcase'):
            total += 1
            skip = case.find('skipped')
            if skip is not None:
                reason = (skip.get('message') or skip.text or 'no reason reported').splitlines()[0]
                skipped.append(f"- {case.get('classname')}.{case.get('name')} — {reason}")
    summary = f"Java fixtures ran {total - len(skipped)} of {total} tests.\n" + '\n'.join(skipped)
    print(summary)
    if path := os.getenv('GITHUB_STEP_SUMMARY'):
        with open(path, 'a') as output:
            print(summary, file=output)
    return 0 if total and not skipped else 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1]))
