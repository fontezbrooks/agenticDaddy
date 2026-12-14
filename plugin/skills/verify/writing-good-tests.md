# Writing Good Tests

**Read this before** writing or changing a test, adding a mock, or adding a
cleanup or helper method that only tests use.

Adapted from superpowers, `skills/test-driven-development/writing-good-tests.md`
(MIT, see `NOTICE`).

## Overview

A test exists to catch a specific break. Two principles govern everything
here:

```
1. Every test names the break it catches
2. Every test exercises the real thing
```

A test that was written first and watched failing against real code has
already proven it can fail. It earns a mock only when the real dependency
proves slow or external. That is why the plan records the failing run (see
"The Failing Run Is Recorded" below).

## Principle 1: Name the Break

Before writing the test body, answer: **what production change should
make this test fail, and is that change a bug or a decision?** A test
earns its place by catching a wrong branch, missing side effect, wrong
argument, boundary case, or broken contract.

In a plan, the answer goes in the task's `Catches:`. `ad.mjs plan new`
rejects a `Test: new` or `Test: changed` task whose `Catches:` is empty.

**Derive expectations independently.** Use literals and hand-checked
fixtures; table-driven tests with literal `want` values are the preferred
shape. An expectation computed by the code under test, or by its helpers,
passes no matter what that code does:

```typescript
// ❌ Mirror assertion: the same builder computes both sides, always true
const expected = buildSearchQuery({ tag: 'urgent' });
expect(buildSearchQuery({ tag: 'urgent' })).toBe(expected);

// ✅ Hand-derived literal
expect(buildSearchQuery({ tag: 'urgent' })).toBe('tag:"urgent"');
```

**No change detectors.** If only intentional decisions can fail a test
(a constant's value, exact message wording, private structure), it fires
on redesign and sleeps through bugs. Test the behavior that depends on
the decision: not `expect(MAX_RETRIES).toBe(5)` but "a failing call is
retried 5 times and the 6th attempt never happens."

**Behavior, not text.** Asserting that a script, skill, or config
contains an exact line proves only that the source is the source. Run
scripts against controlled inputs and assert outputs, side effects, or
exit codes. Documents that instruct agents are tested by the consuming
agent's behavior: for this plugin's skills, that is a pressure scenario
(a headless run of the skill under a tempting prompt, beside a control
run without the plugin). Prose for humans earns no test at all.

**Your code, not the framework.** Test the contract your code makes at
its boundaries: the route you register, the query you emit, the payload
you produce. Upstream mechanics are their maintainers' tests to write
(the classic: asserting your router invokes a registered handler is the
framework's test, not yours). When upstream behavior genuinely surprised
you, write one narrow characterization test naming the assumption. The
same boundary applies inside your code: constructors, getters, constants,
and trivial forwarding earn tests only when they validate, normalize,
default, derive, enforce, or cause side effects. Otherwise assert the
first consumer-visible result that depends on them.

### Gate Function

```
BEFORE writing the test body:
  Name the production change that would make this test fail.

  Cannot name one            → redesign around an observable behavior
  "The source text changed"  → run the artifact and assert its effects
  Only intentional decisions → change detector; test the behavior
                               that depends on the decision

  Confirm the expected value is derived without the code under test.
  IF it reuses the code's logic or helpers:
    Replace it with a literal or hand-checked fixture
```

## Principle 2: Exercise the Real Thing

**The mock earns no assertions.** A mock assertion passes when the mock
is present and fails when it is absent. It says nothing about the
component. Assert the real component's behavior; if the mock is what you
are checking, unmock it or delete the assertion.

```typescript
// ✅ Real behavior
expect(screen.getByRole('navigation')).toBeInTheDocument();

// ❌ Mock existence
expect(screen.getByTestId('sidebar-mock')).toBeInTheDocument();
```

Ask of every assertion: "Are we testing the behavior of a mock?"

**Mock at the right level.** Learn every side effect of the real method
before replacing it; mock the slow or external operation and keep what
the test depends on real. When unsure, run the test against the real
implementation first and observe what actually needs to happen.

```typescript
// ❌ The mock swallows the config write that duplicate detection reads
vi.mock('ToolCatalog', () => ({
  discoverAndCacheTools: vi.fn().mockResolvedValue(undefined)
}));

// ✅ Mock only the slow server startup; the config write stays real
vi.mock('MCPServerManager');
```

**Make doubles specific.** When arguments, call counts, or ordering are
part of the contract, assert them. A fake that accepts anything verifies
nothing. Give each branch (success, error, malformed) its own fixture or
spy, so the wrong branch cannot satisfy the expectation.

**Mirror real data completely.** Mock the complete structure as it exists
in reality, with all documented fields, not just the ones your test reads.
Partial mocks fail silently when downstream code reads an omitted field:
the test passes while integration breaks.

**Production classes carry production methods only.** Cleanup that only
tests need lives in test utilities, never as a `destroy()` on the
production class. Ask: is this method called only from tests? Does this
class own this resource's lifecycle? Wrong answers → test utility.

**Prefer real components over complex mocks.** When mock setup outgrows
the test logic, mocks miss methods the real components have, or tests
break when the mock changes, switch to an integration test with real
components. Ask: "Do we need to be using a mock here?"

### Gate Function

```
BEFORE adding a mock or test helper:
  List the real method's side effects; keep the ones the test
  depends on real, and mock the slow/external level below them.

  Mock responses mirror the complete real structure.

  A method only tests call lives in test utilities, not production.

  About to assert on the mock itself?
    Unmock it or delete the assertion.
```

## The Failing Run Is Recorded

A test that has never failed has proven nothing. So the failing run is
evidence in the plan file, written by a script, not a claim:

- A task that adds a test is marked `Test: new`. Write the test, then run
  `ad.mjs red T1` **before** the change. It runs the task's `Check` and
  records the result under the task. The check must exit non-zero. If it
  passes, the test catches nothing yet: fix the test, not the record.
- Then make the change and run `ad.mjs done T1`. It refuses to tick a
  `Test: new` task that has no recorded failing run.
- **When the test is the product** (a new Maestro or Playwright flow
  against an app that already works), the failing run comes from pointing
  the test at the fault it should catch: a wrong selector target, a
  build with the bug, a stubbed bad response. If that can't be done,
  mark the task `Test: changed` and say why in `Catches:`.
- A test whose expectations change by decision is `Test: changed`. Its
  `Catches:` still names the break it catches.

## Tests Ship With the Change

A change is complete when the tests its behavior needs are there and
pass. Ship those tests and only those: trivial code and human prose earn
none, and a test written to satisfy process costs maintenance forever.

## The Mutation Check

Before finishing, mentally mutate the production code; at least one test
should fail for each realistic mutation:

- Wrong constant or argument
- Wrong branch handler
- Missing state change or side effect
- Empty or default return
- Missing validation for zero, empty, nil, unauthorized, or malformed input

A mutation nothing catches marks the behavior as unprotected, or the
test as tautological.

## Quick Reference

| When you... | Do |
|-------------|-----|
| Write any test | Name the break it catches: a bug, not a decision |
| Plan a task that adds a test | Mark it `Test: new`, fill `Catches:`, record the failing run with `ad.mjs red` |
| Build an expected value | Derive it by hand; never with the code under test |
| Test a script or document | Run it, or pressure-test its consumer; never grep its text |
| Reach for a dependency test | Test your boundary contract, not their documented mechanics |
| Want to assert on a mocked element | Test the real component, or unmock it |
| Are about to mock a method | Learn its side effects; mock the slow/external level |
| Build a mock response | Mirror the real structure completely |
| Need cleanup only tests use | Put it in test utilities |
| Watch mock setup balloon | Switch to an integration test with real components |
| Finish a test file | Run the mutation check |

## Warning Signs

- Setup and assertion share the same object, guaranteeing equality
- The test can fail only through a panic, crash, or missing selector
- The test fails on every intentional change, never on accidental breakage
- Expected values are hidden behind loops, builders, or helpers
- The test greps source text, or asserts a removed symbol stays removed
- The test would still matter if only the framework remained
- The test exists for coverage, checking no side effect or outcome
- An assertion checks a `*-mock` test ID, or fails if you remove the mock
- A method is called only from test files
- Mock setup is more than half the test, or you can't explain why the mock is needed
- Mocking "just to be safe"
- A `Test: new` task with no `Red:` line, or a `Red:` line recorded after the change
