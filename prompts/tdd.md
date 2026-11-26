---
description: Pure red-green-refactor cycle for a focused change
argument-hint: "<behavior to add>"
---

Use the subagent tool with the chain parameter to execute this TDD cycle for: $@

1. First, use the "tester" agent to write failing tests that specify: $@ (the tests must fail because the behavior is missing)
2. Then, use the "builder" agent to write the minimal implementation that makes the tests from the previous step pass (use {previous} placeholder)
3. Finally, use the "refiner" agent to refactor the new code while keeping the suite green (use {previous} placeholder)

Do not let the builder add behavior beyond what the tests specify. If the change touches unfamiliar code, run a "scout" agent first and inline its findings into the tester's task.
