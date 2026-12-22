import { isDeepStrictEqual as equal } from 'node:util';
import { object } from './stdio.js';

// A null segment means every array element. Quote literal keys containing dots or brackets.
function pathOf(parts) {
  let path = '';
  for (const key of parts) {
    if (key === null) path += '[]';
    else if (/^[A-Za-z_]\w*$/.test(key)) path += (path ? '.' : '') + key;
    else path += `[${JSON.stringify(key)}]`;
  }
  return path || '(root)';
}

function compatibleShape(left, right) {
  if (!object(left) || !object(right) || !left.type) return false;
  const shape = ({ description, title, examples, ...rest }) => rest;
  return equal(shape(left), shape(right));
}

// Try one local edit at a time. Never mutate the caller's examples or overwrite a field.
function tryRename(args, parts, from, to, validate) {
  const copy = structuredClone(args);
  let nodes = [copy];
  for (const key of parts) {
    nodes = nodes.flatMap(item => key === null ? (Array.isArray(item) ? item : [])
      : object(item) && Object.hasOwn(item, key) ? [item[key]] : []);
  }
  let edited = false;
  for (const item of nodes) {
    if (!object(item) || !Object.hasOwn(item, from)) continue;
    if (Object.hasOwn(item, to)) return false;
    Object.defineProperty(item, to, Object.getOwnPropertyDescriptor(item, from));
    delete item[from];
    edited = true;
  }
  return edited && validate(copy);
}

export function explain(before, after, rejected, validate) {
  const fields = [], hints = [];
  function walk(a, b, parts) {
    if (equal(a, b)) return;
    const note = (change, path = parts) => fields.push({ path: pathOf(path), change });
    if (a === undefined || b === undefined) return note(a === undefined ? 'schema added' : 'schema removed');
    if (!object(a) || !object(b)) return note('schema changed');
    const left = a.properties ?? {}, right = b.properties ?? {};
    const was = new Set(a.required), now = new Set(b.required);
    const removed = Object.keys(left).filter(k => !Object.hasOwn(right, k));
    const added = Object.keys(right).filter(k => !Object.hasOwn(left, k));
    for (const key of removed) note('property removed', [...parts, key]);
    for (const key of added) note('property added', [...parts, key]);
    for (const key of now) if (!was.has(key)) note('now required', [...parts, key]);
    for (const key of was) if (!now.has(key) && !removed.includes(key)) note('no longer required', [...parts, key]);

    if (validate && removed.length === 1) {
      const from = removed[0];
      const candidates = added.filter(k => was.has(from) === now.has(k) && compatibleShape(left[from], right[k]));
      if (candidates.length === 1) {
        const to = candidates[0];
        const passes = rejected.filter(c => tryRename(c.arguments, parts, from, to, validate)).map(c => c.id);
        hints.push({ from: pathOf([...parts, from]), to: pathOf([...parts, to]), passes });
      }
    }
    for (const key of Object.keys(left)) {
      if (Object.hasOwn(right, key)) walk(left[key], right[key], [...parts, key]);
    }
    walk(a.items, b.items, [...parts, null]);
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (['properties', 'required', 'items', 'description', 'title', 'examples', 'default', '$comment'].includes(key)) continue;
      if (equal(a[key], b[key])) continue;
      if (key === 'type') note(`type: ${a.type ?? 'any'} → ${b.type ?? 'any'}`);
      else if (typeof a[key] === 'number' && typeof b[key] === 'number' && key !== 'const') {
        note(`${key}: ${a[key]} → ${b[key]}`);
      } else if (key === 'enum' && a.enum && b.enum) {
        const lost = a.enum.filter(x => !b.enum.some(y => equal(x, y))).length;
        const gained = b.enum.length - a.enum.length + lost;
        if (lost || gained) note(`enum: ${lost} removed, ${gained} added`);
      } else note(`${key} ${a[key] === undefined ? 'added' : b[key] === undefined ? 'removed' : 'changed'}`);
    }
  }
  walk(before, after, []);
  return { fields, hints };
}
