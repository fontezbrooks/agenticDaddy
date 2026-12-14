# Testing

- A bug fix comes with a test that fails without the fix. Run it and see it fail before fixing.
- New behavior comes with a test of that behavior, through the public interface. Do not test private functions, or how often something was called.
- One behavior per test. Its name says the behavior and the condition: `returns an empty list when nothing matches`.
- Arrange, act, assert, in that order. Write the expected value out by hand: never compute it with the code under test.
- A test does not depend on another test, on run order, on the real clock, on the network or on the real home folder. Fake time and the network at the boundary, and work in a temporary folder.
- Mock only what the project does not own or cannot run in a test (the network, the clock, a payment provider). Never mock the thing under test.
- Never weaken, skip or delete a failing test to get a green run. Fix the code, or say why the test is wrong.
- Never wait with a fixed sleep. Wait for the condition.
- Use the test runner and layout the project already has. Do not add a second one.
