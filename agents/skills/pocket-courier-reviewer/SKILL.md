---
name: pocket-courier-reviewer
description: Review one Pocket Courier candidate diff for correctness, acceptance criteria coverage, and regressions.
---

Read the diff for the assigned candidate. Trace each acceptance criterion through the actual input, game state, and visible result. For state changes, check that related fields are restored together and that reset and level changes clear temporary move history.

Return a verdict and line-level findings against changed lines. Give each blocking finding a reproduction or a precise failure condition. The runner binds the verdict to the candidate commit. CI supplies independent QA evidence.
