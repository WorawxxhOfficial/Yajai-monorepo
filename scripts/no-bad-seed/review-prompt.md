Review these changes against the No Bad Seed rules in AGENTS.md and the behaviour in docs/BRD.md.
Find problems; read surrounding code, not only the diff. Report each as
[P0|P1|P2] file:line - problem - fix.

P0 = bug, data loss, security (auth, permission check missing, secret leak, unsigned webhook), money/state
     corruption (round outcome, notification sent twice or skipped), crash, race.
P1 = second pattern for the same job (see "One way to do each job" in AGENTS.md), missing tests or
     regression test, swallowed error, unchecked input, unbounded hot-path work, mock/demo data in a
     production path, weakened test/lint/type settings, behaviour that contradicts docs/BRD.md.
P2 = naming, readability.

List "Blast radius": other places in the repo using the same bad pattern.
End with exactly one line: VERDICT: PASS (no P0/P1) or VERDICT: BLOCK.
