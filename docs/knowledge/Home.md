# RiderSync engineering knowledge

Start with the question closest to the rider's experience. Each topic identifies the owner, the rule that matters, and a way to check it.

| Question | Read |
| --- | --- |
| Why did opening a summary mark chat messages as read? | [Chat and unread receipts](Chat-and-receipts.md) |
| Can a GPS signal account for a missing rider? | [Location and roll call](Location-and-roll-call.md) |
| Has my emergency contact acknowledged an SOS? Which garage details may other riders see? | [SOS, trusted contacts and garage privacy](Safety-and-garage.md) |
| Did confirming this booking collect money? Can two guests take the last spot? | [Bookings, payments and event capacity](Bookings-and-admission.md) |
| Which service owns this URL in Compose or the hybrid deployment? | [Request routing and ownership](Request-routing.md) |
| Which test or measurement would establish that this fix works? | [Verification and field evidence](Verification-and-evidence.md) |

## Use this vault

Open just `docs/knowledge` as a folder vault in Obsidian. The topic links work as ordinary Markdown links, including in Git. Links to code use paths relative to the note. Follow those in a repository editor or on GitHub when the target is outside the vault. No plugin, synchronization service, or index build is required.

From the repository root, search with `python3 scripts/knowledge.py search "unread blue ticks"`. Open the strongest match and inspect its source before acting. Run `python3 scripts/knowledge.py check` to check topic links, evidence paths and quoted source markers. It can detect a removed source marker. Whether the surrounding code still supports the claim requires reading it.

## Keep it trustworthy

Add a note when a recurring question has a concrete answer in this repository. Give it a descriptive title, search tags, the owning component, a failure example and a discriminating check. Add it to this page. End each topic with an Evidence section containing one or more bullet links to tracked source files. Follow each link with a short, exact source excerpt in backticks so drift is detectable. Cite the behavior and its test where both exist.

Use synthetic examples. Keep credentials, chat transcripts, exact rider locations, provider identifiers and private incident records out of the vault. Record field-test requirements as open questions until someone supplies evidence. The older local AI_KNOWLEDGE_BASE.md includes design proposals such as payment integrations. Check current handlers before carrying any of those claims forward.

The vault is shared project documentation. The local eng-memory SQLite store holds proposed or owner-approved lessons and benchmark history. If an approved lesson is broadly useful to this project, verify it against the current checkout and propose a note edit through the normal review process. A memory entry does not publish itself.
