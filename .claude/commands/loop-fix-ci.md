Please follow the following steps.

1 -- Load the loop skill so you understand what it means to loop until something is completed.
2 -- Please loop until CI passes on the open PR we have for this work. See below for some considerations.

- If unit tests are failing, try to fix them locally first, then push. This saves CI minutes.
- Similarly, if integration tests are failing, fix them locally first, then push.

For everything else, you can make the changes you think are necessary, then push the code to remote and watch CI to see if it worked.

## Pre-push checks to run before the first push (saves CI minutes)

Run the CI checks configured for this project locally before pushing. Common checks include:

- **Linting** — Run the project's linter
- **Type checking** — Run the project's type checker
- **Tests** — Run the project's test suite

Check the project's CI configuration or `package.json` / `Makefile` / build scripts to determine the exact commands.