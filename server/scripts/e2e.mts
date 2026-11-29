// End-to-end check against a local `npm run dev` worker: auth, key escrow, sync, files, quota.
// Run: node --experimental-strip-types scripts/e2e.mts
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as C from '../../app/src/lib/crypto.ts';
const B = process.env.API_URL ?? 'http://127.0.0.1:8787';
const latestEmail = () => {
  const root = '.wrangler/tmp/email';
  const files: string[] = [];
  const walk = (d: string) => readdirSync(d).forEach((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : f.endsWith('.txt') && files.push(join(d, f))));
  walk(root);
  return readFileSync(files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0], 'utf8');
};
let token = '';
const req = async (method: string, path: string, body?: unknown, raw?: Uint8Array) => {
  const r = await fetch(B + path, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: raw ?? (body ? JSON.stringify(body) : undefined) });
  const t = raw || path.startsWith('/files') && method === 'GET' ? new Uint8Array(await r.arrayBuffer()) : await r.json();
  return { s: r.status, j: t as any };
};
const assert = (c: any, m: string) => { if (!c) { console.error('FAIL', m); process.exit(1); } console.log('ok', m); };
const email = `t${Date.now()}@example.com`;
assert((await req('POST', '/auth/email/start', { email })).s === 200, 'send code');
assert((await req('POST', '/auth/email/start', { email })).s === 429, 'resend cooldown');
await new Promise((r) => setTimeout(r, 300));
const m = [null, null, latestEmail().match(/(\d{6})/)![1]] as string[];
assert((await req('POST', '/auth/email/verify', { email, code: '000000' === m[2] ? '111111' : '000000' })).j.error === 'code_invalid', 'wrong code rejected');
const v = await req('POST', '/auth/email/verify', { email, code: m[2] });
assert(v.s === 200 && v.j.token, 'verify code'); token = v.j.token;
assert((await req('GET', '/me')).j.email === email, 'me');
const k = await req('GET', '/keys'); assert(k.j.hasKey === false && k.j.serverShare, 'no key yet');
const t0 = Date.now();
const bundle = await C.createKeyBundle('123456', k.j.serverShare);
console.log('scrypt ms', Date.now() - t0);
assert((await req('POST', '/keys/setup', { salt: bundle.salt, authKey: bundle.authKey, wrappedKey: bundle.wrappedKey })).s === 200, 'setup');
assert((await req('POST', '/keys/setup', { salt: bundle.salt, authKey: bundle.authKey, wrappedKey: bundle.wrappedKey })).s === 409, 'setup twice rejected');
const k2 = await req('GET', '/keys'); assert(k2.j.hasKey && k2.j.salt === bundle.salt, 'has key');
const bad = await C.derivePin('654321', k2.j.salt);
assert((await req('POST', '/keys/unlock', { authKey: bad.authKey })).s === 403, 'wrong pin');
const good = await C.derivePin('123456', k2.j.salt);
const u = await req('POST', '/keys/unlock', { authKey: good.authKey }); assert(u.s === 200, 'unlock');
const mk = C.unwrapMasterKey(good.pinKey, u.j.serverShare, k2.j.salt, u.j.wrappedKey);
assert(Buffer.from(mk).equals(Buffer.from(bundle.masterKey)), 'master key roundtrip');
// sync
const id = 'note_' + Math.random().toString(36).slice(2, 12);
const p1 = await req('POST', '/sync', { changes: [{ id, base: 0, data: C.sealJSON(mk, { body: '# Hi' }, `note:${id}`) }] });
assert(p1.j.accepted[0]?.version === 1, 'push new');
const p2 = await req('POST', '/sync', { changes: [{ id, base: 0, data: 'x' }] });
assert(p2.j.conflicts.length === 1 && p2.j.accepted.length === 0, 'conflict detected');
const pull = await req('GET', '/sync?since=0');
assert(pull.j.changes.length === 1 && C.openJSON<any>(mk, pull.j.changes[0].data, `note:${id}`).body === '# Hi', 'pull + decrypt');
const idle = await req('GET', `/sync?since=${pull.j.cursor}`); assert(idle.j.changes.length === 0, 'idle pull empty');
const p3 = await req('POST', '/sync', { changes: [{ id, base: 1, deleted: true }] }); assert(p3.j.accepted[0].version === 2, 'delete tombstone');
// files
const enc = C.seal(mk, new Uint8Array(1000).fill(7), 'file:f1');
const fid = 'file_' + Math.random().toString(36).slice(2, 12);
const up = await fetch(B + '/files/' + fid, { method: 'PUT', headers: { authorization: `Bearer ${token}` }, body: enc });
assert(up.status === 200, 'upload');
assert((await req('GET', '/me')).j.storageUsed === enc.length, 'quota counted');
const dl = await req('GET', '/files/' + fid); assert(C.open(mk, dl.j, 'file:f1').length === 1000, 'download + decrypt');
await req('DELETE', '/files/' + fid); assert((await req('GET', '/me')).j.storageUsed === 0, 'quota released');
const tok = token; token = 'v1.x.9999999999.abc'; assert((await req('GET', '/me')).s === 401, 'bad token'); token = tok;
assert((await req('POST', '/keys/reset', { confirm: 'DELETE' })).s === 200, 'reset');
assert((await req('GET', '/keys')).j.hasKey === false, 'reset clears key');
console.log('ALL OK');
