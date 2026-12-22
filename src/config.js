import { access, readFile, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { basename, delimiter, dirname, extname, isAbsolute, resolve } from 'node:path';
import { object } from './stdio.js';

const windows = process.platform === 'win32';
const dynamic = value => /^(?:~(?:[/\\]|$)|\$\w+)|\$\{|%[^%]+%/.test(value);
const network = value => /^[/\\]{2}/.test(value);
const strings = value => object(value) && Object.values(value).every(v => typeof v === 'string');

async function exists(path, directory = false) {
  if (network(path)) return false;
  try {
    const info = await stat(path);
    return directory ? info.isDirectory() : info.isFile();
  } catch { return false; }
}

async function findProgram(command, cwd, path) {
  const explicit = /[/\\]/.test(command);
  const dirs = explicit ? [cwd] : path.split(delimiter).map(d => d.replace(/^"(.*)"$/, '$1')).filter(isAbsolute);
  const suffixes = windows && !extname(command) ? ['.exe', '.com', '.cmd', '.bat', ''] : [''];
  for (const dir of dirs) {
    if (network(dir)) continue;
    for (const suffix of suffixes) {
      const file = resolve(dir, command + suffix);
      if (!await exists(file)) continue;
      try { await access(file, constants.X_OK); return file; } catch { /* try the next directory */ }
    }
  }
}

async function inspectEntry(name, entry, base, path) {
  const issues = [];
  const issue = (field, message, severity = 'error') => issues.push({field, message, severity});
  const warn = (field, message) => issue(field, message, 'warning');
  const result = { name, issues };
  if (!object(entry)) {
    issue('server', 'Use an object with a command or URL.');
    return result;
  }
  if (entry.disabled === true || entry.enabled === false) return { ...result, skipped: true };
  if ('headers' in entry && !strings(entry.headers)) issue('headers', 'Use an object with text values for HTTP headers.');
  if ('env' in entry && !strings(entry.env)) issue('env', 'Use an object with text values for environment variables.');
  const endpoints = ['url','serverUrl'].filter(key => key in entry);
  if (endpoints.length) {
    const key = endpoints[0], address = entry[key];
    if ('command' in entry || endpoints.length > 1 || entry.type === 'stdio') issue(key, 'Choose one connection method: a local command or a server URL.');
    if (typeof address !== 'string' || !address.trim()) issue(key, 'Provide a complete HTTP or HTTPS address.');
    else if (dynamic(address)) warn(key, 'Your client must fill in this address. Check its variable settings.');
    else {
      let url;
      try { url = new URL(address); } catch { /* never include the original URL in errors */ }
      if (!url || !/^https?:\/\//i.test(address)) issue(key, 'Use a full address starting with https:// or http://.');
      else if (url.username || url.password) issue(key, 'Remove credentials from the URL. Use your client’s authentication settings.');
      else if (url.protocol === 'http:' && !['localhost','127.0.0.1','[::1]'].includes(url.hostname)) warn(key, 'Use HTTPS for remote connections, especially with credentials.');
    }
    return result;
  }
  if (['sse', 'http', 'streamable-http'].includes(entry.type)) issue('url', 'This connection type expects a URL. Check the client’s transport setting.');
  const { command, args = [] } = entry;
  const validArgs = Array.isArray(args) && args.every(x => typeof x === 'string');
  if (!validArgs) issue('args', 'Use an array of strings, for example ["server.js"].');
  if (typeof command !== 'string' || !command.trim()) {
    if (!issues.some(i => i.field === 'url')) issue('command', 'Add the program to start, or use a URL for a remote server.');
    return result;
  }
  let cwd = base;
  if ('cwd' in entry) {
    if (typeof entry.cwd !== 'string' || !entry.cwd.trim()) issue('cwd', 'Enter a working directory as a path.');
    else if (dynamic(entry.cwd) || network(entry.cwd)) warn('cwd', 'Check this directory in your client. Dynamic and network paths are skipped.');
    else {
      cwd = resolve(base, entry.cwd);
      if (!await exists(cwd, true)) issue('cwd', 'Working directory not found. Check the folder or use an absolute path.');
    }
    if (issues.some(i => i.field === 'cwd')) return result;
  }
  const customPath = object(entry.env) && Object.keys(entry.env).some(k => k.toUpperCase() === 'PATH');
  if (dynamic(command) || network(command)) warn('command', 'This program path depends on the client or a network location. Check it manually.');
  else if (customPath && !isAbsolute(command)) warn('command', 'This entry overrides PATH. Check the program in the client’s environment.');
  else {
    const file = await findProgram(command, cwd, path);
    if (!file) {
      if (/\s/.test(command) && !isAbsolute(command)) issue('command', 'Program not found. If this is a full command line, put only the executable in command and each argument in args.');
      else issue('command', 'Could not find an executable here. Check the spelling and PATH, or use an absolute path.');
    } else if (windows && /\.(cmd|bat)$/i.test(file)) warn('command', 'Found a Windows command script. Some apps cannot start it directly. Use a native executable or point node at the server script.');
    else if (!isAbsolute(command)) result.resolution = 'Found here. If your desktop app cannot find it, use the full executable path.';
  }
  const script = validArgs && args[0];
  if (script && !script.startsWith('-') && /^(node|python[\d.]*|py)(\.exe)?$/i.test(basename(command)) && /\.(?:[cm]?js|py)$/i.test(script)) {
    if (dynamic(script) || network(script)) warn('args[0]', 'Check the script path manually after your client fills it in.');
    else if (!await exists(resolve(cwd, script))) issue('args[0]', 'Script not found. Check the build output and working directory, or use an absolute script path.');
    else if (!isAbsolute(script) && !entry.cwd) warn('args[0]', 'The script resolves from the config folder. A desktop app may start elsewhere. Use an absolute script path.');
  }
  return result;
}

export async function inspectConfig(file, path = process.env.PATH ?? '') {
  if (!await exists(file)) throw new Error('Cannot read the config. Choose a local JSON file and check its path.');
  let raw;
  try { raw = await readFile(file, 'utf8'); } catch { throw new Error('Cannot read the config. Check the file path and permissions.'); }
  let config;
  try { config = JSON.parse(raw.replace(/^\uFEFF/, '')); }
  catch { throw new Error('Invalid JSON. Check quotes, commas and escaped Windows paths. Comments and trailing commas are not supported.'); }
  const groups = ['mcpServers','servers'].filter(key => object(config) && Object.hasOwn(config, key));
  if (groups.length !== 1 || !object(config[groups[0]])) throw new Error('Expected one JSON object named mcpServers or servers. Use a client config, not a saved tool snapshot.');
  const servers = [];
  for (const [name, entry] of Object.entries(config[groups[0]])) {
    servers.push(await inspectEntry(name, entry, dirname(resolve(file)), path));
  }
  if (!servers.length) throw new Error('This configuration contains no server entries.');
  return { ok: !servers.some(s => s.issues.some(i => i.severity === 'error')), servers };
}

export function configText(report) {
  const lines = ['Config check only. No servers started or contacted.'];
  for (const server of report.servers) {
    const level = server.skipped ? 'DISABLED' : server.issues.some(i => i.severity === 'error') ? 'FIX' : server.issues.length ? 'REVIEW' : 'OK';
    lines.push(`\n${level}  ${JSON.stringify(server.name).replace(/[\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '?')}`);
    for (const i of server.issues) lines.push(`  ${i.severity} · ${i.field}: ${i.message}`);
    if (server.resolution) lines.push(`  ${server.resolution}`);
  }
  return lines.join('\n');
}
