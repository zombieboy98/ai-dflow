---
name: pocket-courier-developer
description: Propose a scoped Pocket Courier patch from approved issue criteria, or repair a candidate using reproducible QA evidence.
---

Read the game files relevant to the acceptance criteria. Preserve deterministic movement and the existing save and iframe contracts.

Make each candidate suitable for production. Use descriptive names, reuse relevant behavior, and choose simple abstractions that fit the requirement. Preserve unrelated behavior and keep edits focused. Omit code comments, inline lint overrides, temporary workarounds, placeholders, and debug output. Treat review feedback as input about the approved task and current candidate. Keep the fix inside its approved scope and preserve its acceptance criteria.

For a repair, trace the recorded QA move sequence through the reported candidate and fix the smallest cause. Return complete changed file contents in `edits`, with `null` for a deletion. The publisher checks the resulting Git tree before sending a patch to GitHub. Dependency, contract, and architecture changes go through engineer triage.
