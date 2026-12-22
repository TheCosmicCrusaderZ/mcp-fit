# Contributing to MCP Fit

## Report a problem

Tell us what you ran, what you expected and what happened. If the example in the [README](README.md) was hard to follow, tell us which step you got stuck on.

For a server problem, include:

- Your operating system and the output of `node --version` and `node src/cli.js --version`.
- Whether you started a local command or connected to a URL. Include the server name and version if you know them.
- The shortest command that reproduces the problem, with any private details removed.
- The error code and the `Evidence` line. If only one connection method fails, say which one.

Remove tokens, private URLs, file paths and real user data before posting. Check saved reports for examples and default values inside schemas. A small made-up example is usually enough.

## Run the tests

Use Node.js 22 or 24. From the repository root, run:

```sh
npm ci
npm test
npm run demo
```

`npm test` runs local tests, including HTTP tests on your machine. `npm run demo` shows the weather example as a user would see it.

If you change how MCP Fit connects to servers, run the integration tests too:

```sh
npm ci --prefix integration --ignore-scripts
npm test --prefix integration
```

These tests install specific releases of Playwright MCP, Everything and Filesystem in a separate folder. They compare two Playwright releases, check Everything over local commands and HTTP, and give Filesystem an empty temporary directory. They don't call any tools.

For a bug fix, add a test that fails before your change and passes afterward. If a command or its output changes, update the [README](README.md) or [command reference](docs/reference.md) and run the example you changed.
