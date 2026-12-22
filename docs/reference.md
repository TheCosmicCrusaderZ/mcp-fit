# MCP Fit command reference

Start with the [guided demo](../README.md#start-here) if this is your first run. Run commands from the project folder. If you installed the command separately, replace `node src/cli.js` with `mcp-fit`.

| Command | When to use it |
| --- | --- |
| `npm start` or `mcp-fit start` | Choose a tutorial or walk through a check in your terminal. The local file option runs one trusted Node.js script without extra arguments. |
| `npm run learn` or `mcp-fit learn` | Watch the tutorial without prompts. The example fixes a copy in memory. |
| `node src/cli.js check -- node examples/server.js` | Get a short explanation, including suggestions. Uses automatic connection selection by default. |
| `node src/cli.js doctor -- node examples/server.js` | Inspect timings, descriptions and both protocol versions. |

Choose one source: a local command after `--`, a server address after `--url`, or a saved snapshot after `--from`. Put all MCP Fit options before `--`.

```sh
node src/cli.js doctor --era auto --cases examples/cases.json --policy examples/policy.json -- node examples/server.js
node src/cli.js doctor --all --html health.html --markdown health.md -- node examples/server.js
node src/cli.js doctor --url https://example.org/mcp --era auto --all --save inventory.json
```

## Check a client config

```sh
node src/cli.js config examples/mcp.json --json
```

Use a local, strict JSON file with one top-level `mcpServers` or `servers` object. Comments, trailing commas and TOML aren't supported. `config` reads only the file you choose. It doesn't search your computer for settings, edit the file, run a command or contact remote servers.

For local entries it checks `command`, `args`, `env` and `cwd`. Bare commands are looked up on this terminal's PATH. Relative paths start at the config folder unless you set `cwd`. A direct Node or Python script in the first argument is checked for existence. Windows command scripts may require a client-specific launcher. Variable substitutions and custom PATH settings need manual review. For remote entries it checks `url` or `serverUrl` and the shape of `headers`, not authentication or reachability.

Exit 0 allows warnings and disabled entries, 1 means an entry needs fixing, and 2 means the file or command couldn't be read. Output includes server names and field names, but omits command values, arguments, URLs, headers and environment values. Don't put secrets in server names.

## Compare two releases

A snapshot is a JSON file containing the tools and rules a server advertised. Save one from the version people use today. That file is your baseline.

```sh
node src/cli.js --save before.local.json -- node examples/server.js
node src/cli.js --baseline before.local.json --cases examples/cases.json -- node examples/server.js --breaking
```

The second command checks the updated weather tool. It exits with code 1 because a request that used to pass now fails:

```text
× city-only (weather) newly rejected
  /units [required] Missing required field. Supply it or check whether it was renamed.
✓ explicit-units (weather) accepted both
```

`newly rejected` means the old version accepted the example. `rejected both` means it already failed before the update. Check the example itself before blaming the release.

If you've already saved both versions, compare them without starting either server. Use `--from` for the new version and `--baseline` for the old one:

```sh
node src/cli.js --from candidate.json --baseline before.local.json --cases examples/cases.json
```

## Connect over HTTP

Use `--url` for a trusted server. If it needs a bearer token, set the `MCP_TOKEN` environment variable before you run the command. Pass the variable's name, not the token itself:

```sh
node src/cli.js --url https://example.org/mcp --token-env MCP_TOKEN
```

Use a token with only the permissions you need. Keep it out of the URL. MCP Fit requires HTTPS for bearer tokens except on the local machine. It won't follow redirects, sign in with OAuth or retry failed authentication.

POST responses may be JSON or SSE. HTTP auto mode falls back on an unrecognized 400 discovery response or a 200 method-not-found response, not on timeouts, authorization failures or recognized modern version errors. Legacy sessions use the negotiated version and session header; the client attempts to close its own session with DELETE (405 tolerated). No persistent GET stream, SSE resumption, client callbacks or deprecated HTTP+SSE transport. HTTP supports revisions from 2025-03-26 onward among the versions listed below. A session has a 16 MiB response limit and five times the request timeout.

## Check prompts and resources

`--all` lists prompts, resources and resource templates when the server offers them. MCP Fit doesn't fetch prompt messages or read resource contents. For a release comparison, use `--all` when saving both snapshots and again when comparing them.

Removed entries and newly required prompt arguments fail the check. Changes to descriptions or file types produce warnings unless you use `--strict`. If the server doesn't support listing templates, MCP Fit warns on the first page and continues.

JSON reports include names, MIME types and prompt argument requirements. Snapshots also contain resource addresses, which can reveal private paths.

## Consumer examples and CI policies

To check a saved response too, put its structured payload alongside `arguments` in a case. A missing output schema fails that check; the report identifies output issues under `/structuredContent`. This verifies sample compatibility, not actual execution.

```json
[{"id":"lookup","name":"search","arguments":{"query":"mcp"},"structuredContent":{"count":2}}]
```

Use `--policy FILE` to decide which findings should fail a check. Start with [the weather policy](../examples/policy.json). It requires the `weather` tool and a passing example for every tool. Choose at least one rule. MCP Fit rejects unknown keys, negative limits and conflicting requirements.

| Rule | Meaning |
| --- | --- |
| `requiredTools`, `forbiddenTools` | Arrays of exact, case-sensitive tool names. Check presence only, not permissions. |
| `minTools` | Minimum number of distinct tools. |
| `minCoveragePercent` | Integer 0–100. Coverage counts distinct tools with at least one passing example. Missing tools are listed under `coverage.missing`. |
| `maxWarnings` | Maximum comparison and inventory warnings, excluding Doctor advisories. |
| `maxCatalogBytes`, `maxListingMs` | Maximum compact tool catalog size and total live tool listing time. Missing measurements fail the corresponding gate. |
| `failOn` | Array of Doctor codes: `TOOL_DESCRIPTION`, `PARAM_DESCRIPTION`, `PLACEHOLDER`, `DUPLICATE`, `LARGE_SCHEMA`, `LARGE_CATALOG`, `SLOW_LIST`. |

Policy failures exit 1, like compatibility failures. All selected profiles must pass. No quality gates are active by default.

## GitHub Actions and Markdown

`--markdown FILE` creates a new summary. `--github-summary` appends the same Markdown to `GITHUB_STEP_SUMMARY` on a runner, including for failed checks. Summaries include case IDs and paths, not schemas or sample values. Each category shows up to 20 items, with the whole summary capped at 64 KiB. Use JSON for complete details.

The composite action in this repository checks trusted offline snapshots, installs its own locked CLI dependencies and writes a job summary. Example steps when this repository is checked out at the workflow root:

```yaml
- uses: actions/checkout@v4
- uses: ./
  with:
    from: candidate.json
    baseline: release.json
    cases: consumers.json
    policy: policy.json
    all: 'true'
    strict: 'false'
```

Only `from` is required. Both `all` and `strict` default to false. Do not run untrusted server commands, schemas or PR code in privileged jobs. There is no automatic posting to pull requests.

## Diagnose a server

From this checkout, run `npm ci`, then:

```sh
node src/cli.js doctor -- node examples/server.js
node src/cli.js doctor --era auto --json -- node dist/server.js
node src/cli.js doctor --from release.json
```

The installed command is `mcp-fit doctor -- node dist/server.js`. **Doctor starts the executable twice by default**, once per protocol era. One incompatible profile makes the command exit 1. For a single preferred connection use `--era auto`; with `--save`, explicitly choose `auto`, `legacy` or `modern`. For ordinary compatibility checks without the quality review, omit `doctor`.

- **Health:** elapsed milliseconds for OS process spawn, handshake including server startup, tool listing across all pages, shutdown and local schema compilation. Spawn and handshake overlap; don't add them. These are single-run observations, not benchmarks. Failed attempts can still show timings. Offline mode measures only compilation.
- **Inventory:** UTF-8 bytes of a compact JSON array of names, descriptions and input/output schemas, plus the three largest combined schema sizes. Token count is a rough estimate (UTF-16 code units divided by four), not a model-specific tokenizer or a billing estimate. Client wrappers and other metadata are excluded.
- **Quality:** checks for missing, repeated or placeholder descriptions and nested input fields without documentation. Paths use `/` for properties and `/*` for array items. The check follows direct properties and array items, not references or union alternatives. It cannot judge whether a description is accurate. Older MCP Fit snapshots lack tool descriptions; recapture before comparing inventory sizes. New snapshots retain descriptions, so review them before sharing.
- **Advisories:** schema sizes above 8 KiB, catalogs above 32 KiB and listing times over 1 second prompt review. These are heuristics, not protocol limits. Quality findings only block a check when selected by policy. See `runs[].doctor.findings` for all locations and `runs[].trace.timings` for timings in `--json` output.

## Export a standalone HTML report

```sh
node src/cli.js doctor --html report.html -- node examples/server.js
node src/cli.js doctor --html diff.html --from candidate.json --baseline release.json --cases consumers.json
```

Open the new file directly in a browser. Search findings and schemas, filter by severity, expand a contract or copy a recommendation. If clipboard access is unavailable, Copy selects the text for manual copying. Timings share a scale across profiles. The page uses inline CSS and JavaScript without network requests. Native disclosures work even with scripting disabled.

`--html` works with or without `doctor` and alongside `--json`. It creates a new file only, including when a probe or compatibility check fails (exit 1). Setup or file errors exit 2. Use a different output name for a new run. The report embeds tool descriptions, input and output schemas (including defaults and examples), case IDs and diagnostic paths. Review it before sharing. Raw example arguments, command arguments and stderr are not included.

## Check your own server

Replace the command after `--` with the executable and arguments you'd use to start your stdio server. Use `node path/to/server.js` or `python server.py` directly rather than a shell script or Windows `.cmd` shim. The server inherits the working directory and environment. Only launch trusted code: this is not a sandbox, and startup itself can have side effects.

```sh
node src/cli.js --era both -- node dist/server.js
node src/cli.js --save release.json -- node dist/server.js
node src/cli.js --baseline release.json --cases consumers.json --json -- node dist/server.js
node src/cli.js --from candidate.json --baseline release.json --cases consumers.json
```

`--cases` takes a non-empty JSON array. Use representative, synthetic inputs and unique IDs:

```json
[
  { "id": "mobile-default", "name": "weather", "arguments": { "city": "Makassar" } },
  { "id": "desktop", "name": "weather", "arguments": { "city": "Tokyo", "units": "C" } }
]
```

Each case is expected to work **now**. With a baseline, each gets one of four labels: accepted both, newly rejected, newly accepted, or rejected both. A missing tool rejects the case. Reports include IDs, tool names and failure paths, not argument values. Avoid sensitive names or keys, and review snapshots for private schema defaults and examples before sharing.

## Troubleshooting a failed check

```text
FAIL  modern
  × [DISCOVERY] server/discover: Modern discovery was not accepted.
    Evidence: server/discover: RPC error -32601 (method not found)
    Next: Try --era legacy. For modern clients implement server/discover with supportedVersions, capabilities and resultType complete.
```

This is a protocol mismatch, not evidence that all tools are broken. Auto mode reports when it retries legacy initialization. `PASS` without cases covers discovery and schema compilation only. It never confirms runtime behavior.

| Report | Where to look |
| --- | --- |
| `START`, `EXIT`, `STOP` | Launch command, startup configuration or shutdown after stdin closes |
| `STDOUT`, `ID`, `RPC` | Message framing, request IDs and response envelopes |
| `TIMEOUT`, `CURSOR`, `LIST` | The named request, page number and pagination implementation |
| `SCHEMA` | Tool name and schema location; unsupported schema features may need a different validator |
| Newly rejected | A previously valid example no longer matches. Check the field differences and rename hints. |
| Rejected both | The old schema also rejected this example. Check the example before treating this as a release regression. |

`--json` includes `runs[].trace` with elapsed milliseconds and, when applicable, the last method, page number, fallback reason, stderr byte count and process exit code. A failed probe has a `diagnostic` with code, stage, problem, evidence and action. Case validation lists up to five issues per case in the terminal and all in `cases[].issues` as JSON. Paths are JSON Pointers. A single case can fail multiple constraints, including alternatives in a union. No raw stderr, RPC error payloads or argument values are printed.

## Reading a migration hint

Comparing Playwright MCP 0.0.68 with 0.0.88 yields this excerpt for a saved `old-form` example:

```text
  ! Changed inputSchema: browser_fill_form
    fields[].ref: property removed
    fields[].element: property added
    fields[].target: property added
    fields[].target: now required
    Possible rename: fields[].ref → fields[].target
    Valid after local rename: old-form (verify meaning)
```

MCP Fit suggests a rename only when one field disappeared and one new field matches its required status and schema shape, ignoring titles, descriptions and examples. It tries the change on **copies** of newly rejected inputs, skips collisions, and revalidates the full example. The original failure still blocks the check. Verify that the fields mean the same thing before migrating. No input file is edited.

JSON reports include `comparison` (`none`, `baseline` or `protocol`) and `diffs` with `fields`, `affectedCases` and `hints`. Each hint's `passes` lists examples that validate after that one substitution. Affected cases are counted per tool, not attributed to a single constraint. The comparison follows named properties and array items; more complex constructs such as `oneOf` and `$ref` are flagged by keyword rather than semantically resolved by the diff. The validators still check examples against the compiled schemas.

## Options and CI behavior

| Option | Behavior |
| --- | --- |
| `--era auto` | Default outside Doctor. Try `server/discover` first. On stdio, fall back to `initialize` on timeout or ordinary RPC errors. A modern version error (`-32022`) fails the check. |
| `--era legacy` | Start directly with `initialize`, then send `notifications/initialized`. Useful when a legacy process exits on unfamiliar methods. |
| `--era modern` | Require `2026-07-28` discovery and per-request metadata. No fallback. |
| `--era both` | Launch twice, independently. Both probes and all cases must pass. Tools unique to one protocol are informational unless `--strict` requires parity. An explicit `--baseline` instead checks each run against that inventory, enforcing missing tools even across protocols. |
| `--timeout MS` | Per request, default 5000. Five times that budget per discovery session. Up to 100 pages and 16 MiB stdout. One second for graceful shutdown after stdin closes. |
| `--save FILE` | Write a new snapshot after a successful single live check. Will not overwrite. |
| `--from FILE` | Offline: load a snapshot or a complete `tools/list` result object, not the JSON-RPC envelope. Merge all pages first; no outstanding `nextCursor` allowed. |
| `--baseline FILE` | Flag removed tools as failures; report additions and warn on changed input or output schemas. |
| `--strict` | Fail on changed schemas too, including documentation changes inside schemas. Object key order is ignored; array order matters. Not a semantic compatibility proof. |
| `--json` | Emit one JSON report to stdout. No color codes or child process logs. |

Exit `0` means the selected checks passed, `1` means a compatibility or probe failure, `2` means an options, setup or snapshot-write error. In CI, commit a reviewed baseline and sample cases, then run the check against your built server. Don't regenerate the baseline in the same check. A server without tools produces a warning; require at least one named case to guard against an empty catalog.

## Scope

- Focused on discovery and contracts, not full protocol conformance, actual tool behavior or emulation of a specific AI client. For interactive testing see [MCP Inspector](https://github.com/modelcontextprotocol/inspector); for broader conformance see [the official suite](https://github.com/modelcontextprotocol/conformance).
- Implements [modern discovery](https://modelcontextprotocol.io/specification/2026-07-28/server/discover) and [legacy initialization](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle). Legacy revisions accepted: 2025-11-25, 2025-06-18, 2025-03-26, 2024-11-05. Discovery handles notifications, legacy ping and opaque pagination cursors. Duplicate tool names fail because examples cannot resolve them unambiguously.
- Ajv validates object inputs with JSON Schema 2020-12 by default or explicit `http://json-schema.org/draft-07/schema#`. Formats are annotations, custom keywords aren't enforced, and no remote references are fetched. Output schemas are compiled and compared, not run on live responses. Use trusted schemas: validation is local and not subject to the subprocess timeout.
- Stderr is drained and discarded. Run the server directly to inspect its own diagnostics. Shutdown controls the direct process only, not any detached descendants.

See [Contributing](../CONTRIBUTING.md) for test commands and bug reports.
