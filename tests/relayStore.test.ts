import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { MemoryRelay, UpstashRelay, type RelayStore } from '../server/relayStore';

/**
 * Los guiones que correrán en Redis, ejecutados de verdad: un Redis mínimo escrito en Lua repite lo pedido desde
 * el principio y devuelve lo último. Sin caducidades. Si no hay Lua en el equipo, esta mitad se salta.
 */
const LUA = ['lua', 'luajit', 'lua5.4', 'lua5.1'].find((name) => spawnSync(name, ['-v']).status === 0);
const SHIM = `
local db = {}
local R = {}
function R.SET(k, v) db[k] = tostring(v); return {ok='OK'} end
function R.GET(k) return db[k] or false end
function R.EXISTS(...) local n = 0; for _, k in ipairs({...}) do if db[k] then n = n + 1 end end; return n end
function R.DEL(...) local n = 0; for _, k in ipairs({...}) do if db[k] then n = n + 1 end; db[k] = nil end; return n end
function R.EXPIRE() return 1 end
function R.LLEN(k) return db[k] and #db[k] or 0 end
function R.RPUSH(k, v) db[k] = db[k] or {}; table.insert(db[k], tostring(v)); return #db[k] end
function R.LRANGE(k, a) local out = {}; for i = tonumber(a) + 1, #(db[k] or {}) do out[#out + 1] = db[k][i] end; return out end
redis = {call = function(name, ...) return assert(R[name], name)(...) end}
local load = loadstring or load
function R.EVAL(script, n, ...)
  local all = {...}; KEYS, ARGV = {}, {}
  for i, v in ipairs(all) do if i <= tonumber(n) then KEYS[i] = v else ARGV[#ARGV + 1] = v end end
  return assert(load(script))()
end
local function json(v)
  if v == false or v == nil then return 'null' end
  if type(v) == 'number' then return string.format('%d', v) end
  if type(v) == 'string' then return '"' .. v:gsub('[%c"\\\\]', function(c) return string.format('\\\\u%04x', c:byte()) end) .. '"' end
  if v.ok then return json(v.ok) end
  local out = {}; for i, x in ipairs(v) do out[i] = json(x) end
  return '[' .. table.concat(out, ',') .. ']'
end
`;
const quote = (value: string | number) => `"${[...Buffer.from(String(value))].map((b) => `\\${String(b).padStart(3, '0')}`).join('')}"`;

function redis(): UpstashRelay {
  const history: string[] = [];
  return new UpstashRelay('', '', async <T,>(...args: Array<string | number>) => {
    history.push(`last = redis.call(${args.map(quote).join(',')})`);
    const run = spawnSync(LUA!, ['-'], { input: `${SHIM}local last\n${history.join('\n')}\nprint(json(last))`, encoding: 'utf8' });
    if (run.status !== 0) throw new Error(run.stderr);
    return JSON.parse(run.stdout) as T;
  });
}

const A = 'a'.repeat(43);
const B = 'b'.repeat(43);
const cases: Array<[string, (() => RelayStore) | null]> = [['en memoria', () => new MemoryRelay()], ['con los guiones de Redis', LUA ? redis : null]];

describe.each(cases)('lo que guarda el puente, %s', (_name, make) => {
  it.skipIf(!make)('entrega cada pedido una vez, y solo al computador de la cuenta', async () => {
    const relay = make!();
    expect(await relay.look(120)).toEqual({ desk: null, online: false });
    expect(await relay.ask('uno', 120)).toBe(false);
    await relay.adopt(`${A}|Mi equipo`);
    expect(await relay.look(120)).toEqual({ desk: `${A}|Mi equipo`, online: false });
    expect(await relay.take(B, 45)).toBeNull();
    expect(await relay.take(A, 45)).toEqual({ wanted: true, jobs: [] });
    expect((await relay.look(120)).online).toBe(true);
    expect(await relay.ask('{"id":"1","t":"ñandú \\"x\\""}', 120)).toBe(true);
    expect(await relay.ask('dos', 0)).toBe(true);
    expect(await relay.take(A, 45)).toEqual({ wanted: true, jobs: ['{"id":"1","t":"ñandú \\"x\\""}', 'dos'] });
    expect((await relay.take(A, 45))!.jobs).toEqual([]);
    await relay.adopt(`${B}|Otro`);
    expect(await relay.take(A, 45)).toBeNull();
    await relay.drop();
    expect(await relay.take(B, 45)).toBeNull();
    expect(await relay.look(120)).toEqual({ desk: null, online: false });
  });

  it.skipIf(!make)('un envío repetido, entero o en parte, no duplica la respuesta', async () => {
    const relay = make!();
    await relay.adopt(`${A}|x`);
    expect(await relay.push(A, 'r', 0, ['a', 'b'])).toBe(true);
    expect(await relay.push(A, 'r', 0, ['a', 'b'])).toBe(true);
    expect(await relay.push(A, 'r', 1, ['b', 'c'])).toBe(true);
    expect(await relay.push(B, 'r', 3, ['intruso'])).toBe(false);
    expect(await relay.read('r', 0)).toEqual(['a', 'b', 'c']);
    expect(await relay.read('r', 2)).toEqual(['c']);
    await relay.clear('r');
    expect(await relay.read('r', 0)).toEqual([]);
  });
});
