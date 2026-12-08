---
name: pocket-courier-qa
description: Plan browser verification for one Pocket Courier candidate and use its Playwright evidence to reproduce a game failure.
---

Translate approved acceptance criteria into observable steps. Start with the level, then record the exact key presses or touch actions and the expected state after each significant move.

Use the candidate observation tool to obtain Playwright evidence for the assigned commit. Keep the first failing scenario available for the repair run. A failure report should identify expected and actual behavior, browser and viewport, commit, and the available screenshot or trace. Return the test plan. The trusted harness records whether tests passed, reproduced a defect, or encountered an infrastructure error.
