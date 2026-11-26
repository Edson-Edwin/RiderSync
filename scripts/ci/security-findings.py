"""Print actionable scanner metadata; keep matching secret bytes out of CI output."""
import json
import sys
from pathlib import Path


def summarize(report):
    findings = []
    for result in report["Results"]:
        for issue in result.get("Vulnerabilities") or []:
            findings.append((result["Target"], issue["VulnerabilityID"], issue["PkgName"],
                             issue.get("FixedVersion") or "no fix listed"))
        for secret in result.get("Secrets") or []:
            findings.append((result["Target"], secret["RuleID"], "line", str(secret["StartLine"])))
    for entry in findings:
        print(" | ".join(entry))
    print(f"{len(findings)} high or critical findings")
    return int(bool(findings))


if __name__ == "__main__":
    sys.exit(summarize(json.loads(Path(sys.argv[1]).read_bytes())))
