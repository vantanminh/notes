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
assert((await req('GET', '/me')).j.storageUsed > 0, 'notes count toward quota');
const pull = await req('GET', '/sync?since=0');
assert(pull.j.changes.length === 1 && C.openJSON<any>(mk, pull.j.changes[0].data, `note:${id}`).body === '# Hi', 'pull + decrypt');
const idle = await req('GET', `/sync?since=${pull.j.cursor}`); assert(idle.j.changes.length === 0, 'idle pull empty');
const lease = (action: string, holder: string) => req('POST', `/sync/${id}/lease`, { action, holder });
const holders = ['editor_first', 'editor_second'];
const locks = await Promise.all(holders.map((holder) => lease('acquire', holder)));
assert(locks.map((r) => r.s).sort().join(',') === '200,423', 'only one concurrent edit acquisition succeeds');
const winner = locks.findIndex((result) => result.s === 200);
const a = holders[winner];
const b = holders[1 - winner];
assert(locks[winner].j.change.version === 1, 'acquisition returns current version');
assert((await req('GET', '/sync?since=0')).j.changes.length === 1, 'other readers still see the note during editing');
assert((await req('POST', '/sync/another_note/lease', { action: 'acquire', holder: b })).s === 200, 'another note can be edited independently');
assert((await req('POST', '/sync', { changes: [{ id, base: 1, data: 'stale' }] })).s === 423, 'legacy writer cannot bypass a live lease');
assert((await lease('renew', b)).s === 409, 'only the holder can renew');
assert((await lease('request', b)).j.requested, 'other editor can request release');
assert((await lease('renew', a)).j.releaseRequested, 'holder sees release request');
await lease('release', b);
assert((await lease('acquire', b)).s === 423, 'other editor cannot force release');
const updated = C.sealJSON(mk, { body: '# Updated' }, `note:${id}`);
assert((await req('POST', '/sync', { changes: [{ id, holder: a, base: 1, data: updated }] })).j.accepted[0].version === 2, 'holder saves');
await lease('release', a);
assert((await req('POST', '/sync', { changes: [{ id, holder: a, base: 2, data: 'stale' }] })).j.blocked[0] === id, 'a released token cannot write');
const next = await lease('acquire', b);
assert(next.s === 200 && next.j.change.version === 2 && next.j.change.data === updated && !next.j.releaseRequested, 'handover starts from latest saved content');
const p3 = await req('POST', '/sync', { changes: [{ id, base: 2, holder: b, deleted: true }] });
assert(p3.j.accepted[0].version === 3, 'delete tombstone with a lease');
await lease('release', b);
// Folder metadata is encrypted independently from note content and old sync callers.
const emptyFolders = await req('GET', '/folders');
assert(emptyFolders.s === 200 && emptyFolders.j.version === 0 && emptyFolders.j.data === null, 'empty folder index');
const aad = `folders:v1:${bundle.salt}`;
const names = ['Việc riêng', 'Dự án'];
const attempts = await Promise.all(names.map((name) => req('PUT', '/folders', {
  vault: bundle.salt, base: 0, data: C.sealJSON(mk, { folders: [{ id: 'folder_1', name }], assignments: {} }, aad),
})));
assert(attempts.map((r) => r.s).sort().join(',') === '200,409', 'folder write compare-and-swap is atomic');
assert(attempts.find((r) => r.s === 409)?.j.error === 'folder_conflict', 'folder conflict can be retried');
const folderRow = await req('GET', '/folders');
assert(folderRow.j.version === 1 && names.includes(C.openJSON<any>(mk, folderRow.j.data, aad).folders[0].name), 'folder metadata decrypts');
assert((await req('GET', `/folders?since=1&vault=${bundle.salt}`)).j.unchanged, 'idle folders request skips ciphertext');
assert((await req('PUT', '/folders', { vault: 'wrong_vault', base: 1, data: 'stale' })).j.error === 'folder_vault_changed', 'folder write rejects a previous vault');
assert((await req('PUT', '/folders', { vault: bundle.salt, base: 1, data: 'x'.repeat(512 * 1024 + 1) })).s === 413, 'folder record has a size cap');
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
assert((await req('GET', '/folders')).j.error === 'folder_vault_changed', 'reset clears the folder index');
const replacement = await C.createKeyBundle('123456', (await req('GET', '/keys')).j.serverShare);
assert((await req('POST', '/keys/setup', { salt: replacement.salt, authKey: replacement.authKey, wrappedKey: replacement.wrappedKey })).s === 200, 'new key after reset');
assert((await req('GET', '/folders')).j.version === 0, 'new vault starts without folders');
// device (TV-style) login for the web reader
const html = await fetch(B + '/').then((r) => r.text());
assert(html.includes('<div id="app">'), 'web app served at /');
assert((await fetch(B + '/some/deep/link').then((r) => r.text())).includes('<div id="app">'), 'SPA fallback');
assert((await fetch(B + '/me')).status === 401, '/me still hits the Worker');
const phoneToken = token;
token = '';
const d = await req('POST', '/auth/device/start');
assert(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(d.j.userCode) && d.j.deviceCode, 'device start');
assert((await req('POST', '/auth/device/poll', { deviceCode: d.j.deviceCode })).j.status === 'pending', 'poll pending');
assert((await req('POST', '/device/approve', { userCode: d.j.userCode })).s === 401, 'approve needs auth');
token = phoneToken;
assert((await req('POST', '/device/lookup', { userCode: 'ZZZZ-ZZZZ' })).s === 404, 'lookup unknown code');
assert(typeof (await req('POST', '/device/lookup', { userCode: d.j.userCode.toLowerCase() })).j.client === 'string', 'lookup shows client');
assert((await req('POST', '/device/approve', { userCode: d.j.userCode })).s === 200, 'approve');
assert((await req('POST', '/device/approve', { userCode: d.j.userCode })).s === 404, 'approve is one-shot');
token = '';
const ok = await req('POST', '/auth/device/poll', { deviceCode: d.j.deviceCode });
assert(ok.j.status === 'approved' && ok.j.email === email && ok.j.token, 'poll approved -> session');
assert((await req('POST', '/auth/device/poll', { deviceCode: d.j.deviceCode })).j.status === 'expired', 'device code single use');
token = ok.j.token;
assert((await req('GET', '/me')).j.email === email, 'web session works');
assert((await req('POST', '/auth/device/poll', { deviceCode: 'nope' })).j.status === 'expired', 'bogus device code');
// per-email daily verify budget (spread over fake IPs to stay under the per-IP limiter)
const victim = `v${Date.now()}@example.com`;
await req('POST', '/auth/email/start', { email: victim });
let last: any;
for (let i = 0; i < 21; i++) {
  last = await fetch(B + '/auth/email/verify', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': `10.0.0.${i}` }, body: JSON.stringify({ email: victim, code: '000000' }) }).then((r) => r.json());
}
assert(last.error === 'too_many_attempts', 'daily verify budget per email');
console.log('ALL OK');
