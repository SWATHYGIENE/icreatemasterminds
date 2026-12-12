import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import handler from '../api/apply.js';

const client = readFileSync(new URL('../main.js', import.meta.url), 'utf8');
function formWith(fetch) {
  let submit, resets = 0;
  const button = {}, status = {};
  const form = {
    querySelector: s => s === '.form__status' ? status : button,
    querySelectorAll: () => [], reset: () => { resets++; },
    addEventListener: (_, fn) => { submit = fn; },
    swatMember: {checked: false}, smsConsent: {checked: true},
  };
  const document = {querySelector: s => s === '#apply-form' ? form : null, querySelectorAll: () => []};
  vm.runInNewContext(client, {document, FormData: class extends Map { constructor() { super(); } }, fetch,
    location: {href: 'https://example.test/', search: ''}, URLSearchParams, AbortSignal, AbortController, setTimeout, clearTimeout});
  return {send: () => submit({preventDefault(){}}), button, status, resets: () => resets};
}

for (const [name, reply] of [
  ['a non-JSON page', () => new Response('<html>unexpected page</html>')],
  ['an empty response', () => new Response(null, {status: 204})],
  ['an explicit rejection', () => Response.json({ok:false})],
  ['an HTTP failure', () => Response.json({ok:true}, {status:502})],
  ['a timeout', () => { throw new DOMException('timeout','TimeoutError'); }],
]) {
  test(name + ' leaves answers in place and permits retry', async () => {
    const ui = formWith(async () => reply());
    await ui.send();
    assert.equal(ui.resets(), 0);
    assert.equal(ui.button.disabled, false);
    assert.match(ui.status.className, /is-error/);
  });
}
test('a pending or successful application cannot be sent twice', async () => {
  let sends = 0;
  const ui = formWith(async () => { sends++; return Response.json({ok:true}); });
  await Promise.all([ui.send(), ui.send()]);
  await ui.send();
  assert.equal(sends, 1);
  assert.equal(ui.resets(), 1);
  assert.equal(ui.button.disabled, true);
  assert.match(ui.status.className, /is-ok/);
});
test('application relay refuses redirects, honors consent and accepts the webhook acknowledgement', async t => {
  const prev = process.env.GHL_WEBHOOK_URL;
  t.after(() => { if (prev === undefined) delete process.env.GHL_WEBHOOK_URL; else process.env.GHL_WEBHOOK_URL = prev; });
  process.env.GHL_WEBHOOK_URL = 'https://example.test/webhook';
  const calls = [];
  t.mock.method(globalThis,'fetch', async (_,options) => {
    calls.push(options);
    return new Response(null, {status:204});
  });
  const body = {role:'member',firstName:'Test',lastName:'Only',email:'test@example.test',
    phone:'5175550100',business:'Fixture',industry:'Cleaning',location:'Mason',years:0};
  const res = {status(code){this.code=code;return this;}, json(data){this.data=data;}};
  await handler({method:'POST',headers:{},body},res);
  assert.equal(res.code,400);
  assert.equal(calls.length,0);
  await handler({method:'POST',headers:{},body:{...body,smsConsent:true}},res);
  assert.equal(calls.length,1);
  assert.equal(calls[0].redirect,'error');
  assert.equal(res.code,200);
  assert.equal(res.data.ok,true);
});
