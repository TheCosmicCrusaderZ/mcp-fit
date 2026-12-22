# <img src="assets/mcp-fit.png" alt="" width="40" height="40" align="absmiddle"> MCP Fit

MCP Fit checks whether the requests your app sends still match your server's rules after an update.

Apps use the Model Context Protocol (MCP) to find and use tools on a server. Say a weather tool used to accept a city on its own. Now it also requires a temperature unit. MCP Fit shows you which requests need fixing without calling the weather service.

## Start here

You'll need [Node.js](https://nodejs.org/) 22 or 24. It comes with npm. Download or clone this repository, then open a terminal in the folder that contains `package.json`. On Windows, you can right-click inside the folder and choose **Open in Terminal**.

Run these commands one at a time:

```sh
npm ci
npm start
```

The first command installs the project's dependencies. The second opens a menu in your terminal. If you installed the command from a release that includes the guide, run `mcp-fit start` instead.

Press Enter to try the weather example. You don't need an AI app, an API key or your own server. The guide tests two requests, shows why one stops working after an update, then asks you to pick `C` or `F`. It checks your fix on a copy and leaves the files alone.

If you have a server already, choose its URL, a saved JSON snapshot or a local JavaScript file. Only run a file you trust. If a check fails, fix the problem and type `r` to retry the same check.

Prefer to watch the example without answering questions? Run `npm run learn`.

## Try the weather example by hand

Run this from the same folder:

```sh
node src/cli.js --cases examples/cases.json -- node examples/server.js --breaking
```

**This one should fail.** The `--breaking` option tells the example server to require `units`. Look for these lines:

```text
× city-only (weather) rejected
  /units [required] Missing required field. Supply it or check whether it was renamed.
✓ explicit-units (weather) accepted
```

Open [the two requests](examples/cases.json). The first sends `{"city":"Makassar"}`. The second includes `"units":"C"`, so it still works.

To try the fix, save a copy of `examples/cases.json` as `fixed.local.json` in the project folder. In the first request, change `arguments` to `{"city":"Makassar","units":"C"}`. Then check your copy:

```sh
node src/cli.js --cases fixed.local.json -- node examples/server.js --breaking
```

You should now see `0/2 cases failed`. Both requests match the rules the server publishes, called a *schema*. This check can't tell you whether the weather service is online or the forecast is right.

## When a server won't start

Choose option 5 in `npm start` and enter the path to your app's MCP settings file. You can also try the included example:

```sh
node src/cli.js config examples/mcp.json
```

This checks the JSON and looks for local programs and scripts. It won't launch a server, install anything or connect to a URL. `FIX` points to a problem, such as a missing script. `REVIEW` means the result depends on how your app starts the server. `OK` means the checks found no setup problem, not that the server is online.

If the command works in your terminal but fails in a desktop app, the two may look in different folders. Try the full path to the program and script. See [config checks](docs/reference.md#check-a-client-config) for supported formats.

## Check your own server

If your app starts a **local server**, put its usual start command after `--`. For example, if you normally start it with `node dist/server.js`, run:

```sh
node src/cli.js check -- node dist/server.js
```

Replace `dist/server.js` with the path to your server. Use quotes if the path contains spaces. MCP Fit runs that command with your permissions, so only use code you trust.

If you have a **server URL**, replace the example address with your server's Streamable HTTP address:

```sh
node src/cli.js check --url https://example.org/mcp
```

`check` tries to find a connection method that works and gives you a short explanation. Replace `check` with `doctor` for timings and separate tests of the older and newer connection methods. A server can pass one and fail the other.

## Open a report in your browser

```sh
node src/cli.js doctor --era auto --html report.html -- node examples/server.js
```

Double-click `report.html` in the project folder. Search for `weather` to see which fields lack descriptions. These are suggestions, so the check can still pass. Pick a new filename the next time you run it. MCP Fit won't overwrite a report.

The report works offline. Review it before sharing: tool descriptions and schemas can include private examples or defaults.

## If you're stuck

| What you see | What to try |
| --- | --- |
| `node` or `npm` isn't recognized | Install Node.js, reopen the terminal and run `node --version`. |
| `Cannot find module` | Check that you're in the project folder, run `npm ci`, then check the path after `--`. |
| `method not found` during `server/discover` | Try `--era legacy`. Some servers only support the older connection method. |
| `PASS` but `no consumer examples checked` | The connection worked. Add `--cases` with examples for your own tools to check their inputs. |

For more detail, see [how to compare releases](docs/reference.md#compare-two-releases), [troubleshooting](docs/reference.md#troubleshooting-a-failed-check) or [the full command reference](docs/reference.md). To report a bug or run the test suite, see [Contributing](CONTRIBUTING.md).

[MIT license](LICENSE)
