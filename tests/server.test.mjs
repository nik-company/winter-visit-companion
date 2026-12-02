import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from '../server.mjs';

const PERSONAL_PATH = '/api/summary/personal';
const PROVIDER = 'api.deepseek.com';
const AI_ENV = {
  ALLOW_PERSONAL_AI: 'true',
  DEEPSEEK_API_KEY: 'test-placeholder-not-a-key',
  DEEPSEEK_BASE_URL: 'https://api.deepseek.com/v1/',
  DEEPSEEK_MODEL: 'fake-model',
};
const SELECTED_NOTES = [
  { ref: 'n1', text: 'Synthetic note: waited outdoors.\nFingers tingled.', question: '' },
  { ref: 'n3', text: 'Synthetic note: looked for a drop-off door.', question: 'Is there an indoor place to wait?' },
  { ref: 'n6', text: 'Synthetic note: noticed tingling while unpacking frozen food.', question: '' },
];
const PERSONAL_BODY = { provider: PROVIDER, consent: true, notes: SELECTED_NOTES };
const SAMPLE_SUMMARY = {
  overview: 'The notes mention cold and travel.',
  timeline: [
    { text: 'Waited outdoors for a ride.', noteIds: ['n1'] },
    { text: 'Looked for a drop-off door.', noteIds: ['n3'] },
    { text: 'Noticed tingling while unpacking frozen food.', noteIds: ['n6'] },
  ],
  patterns: [{ text: 'Tingling was noted twice.', noteIds: ['n1', 'n6'] }],
  questions: [{ text: 'Is there an indoor place to wait?', noteIds: ['n3'] }],
};

function completion(summary, finish_reason = 'stop') {
  return Response.json({ choices: [{ finish_reason, message: { content: JSON.stringify(summary) } }] });
}

async function start(t, { fetchImpl = () => assert.fail('Unexpected upstream request'), env = {} } = {}) {
  const server = createServer({ env, fetchImpl });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;
  function request(path, { method = 'GET', headers = {}, body } = {}) {
    return new Promise((resolve, reject) => {
      const req = httpRequest({ hostname: '127.0.0.1', port, path, method, headers, agent: false }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) });
        });
      });
      req.on('error', reject);
      if (Array.isArray(body)) {
        for (const chunk of body) req.write(chunk);
        req.end();
      } else req.end(body);
    });
  }
  return { request, origin, port };
}

function personalPost(origin, body = PERSONAL_BODY, headers = {}) {
  return { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) };
}

test('serves only allowlisted files, with safe headers and HEAD support', async (t) => {
  const { request } = await start(t);
  const index = await request('/');
  assert.equal(index.status, 200);
  assert.match(index.headers['content-type'], /^text\/html/);
  assert.match(index.text, /Winter Visit Companion/);
  assert.match(index.headers['content-security-policy'], /(?:^|; )script-src 'self';/);
  assert.match(index.headers['content-security-policy'], /(?:^|; )style-src 'self' 'unsafe-inline';/);
  assert.doesNotMatch(index.headers['content-security-policy'], /cdn\.jsdelivr\.net/);
  assert.match(index.headers['content-security-policy'], /connect-src [^;]*https:\/\/api\.maptiler\.com/);
  assert.match(index.headers['content-security-policy'], /worker-src [^;]*blob:/);
  assert.equal(index.headers['x-content-type-options'], 'nosniff');
  assert.equal(index.headers['x-frame-options'], 'DENY');
  assert.equal(index.headers['cache-control'], 'no-store');
  const head = await request('/index.html?rev=1', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.text, '');
  assert.equal(Number(head.headers['content-length']), Buffer.byteLength(index.text));
  for (const [path, type] of [
    ['/vendor/maplibre-gl.js', /^text\/javascript/],
    ['/vendor/maplibre-gl.css', /^text\/css/],
    ['/vendor/maplibre-gl.LICENSE.txt', /^text\/plain/],
  ]) {
    const asset = await request(path, { method: 'HEAD' });
    assert.equal(asset.status, 200, path);
    assert.match(asset.headers['content-type'], type);
    assert.ok(Number(asset.headers['content-length']) > 0);
  }
  assert.equal((await request('/api/summary', { method: 'POST' })).status, 404);
  for (const path of ['/.env', '/server.mjs', '/tests/server.test.mjs', '/demo-data.mjs', '/public/demo-data.mjs', '/vendor/maplibre-gl.js.map', '/%2e%2e/.env', '/../.env', '/..%5c.env', '/./index.html', '/%69ndex.html', '//index.html']) {
    assert.equal((await request(path)).status, 404, path);
  }
  assert.equal((await request('/', { headers: { Host: 'external.invalid' } })).status, 403);
  const method = await request('/index.html', { method: 'POST' });
  assert.equal(method.status, 405);
  assert.equal(method.headers.allow, 'GET, HEAD');
});

test('config exposes only browser-safe settings and rejects unsupported methods', async (t) => {
  const { request } = await start(t, { env: { ...AI_ENV, MAPTILER_KEY: 'tiles & browser only' } });
  const res = await request('/api/config');
  assert.equal(res.status, 200);
  const { mapStyleUrl, personalAI, ...extra } = res.json();
  assert.deepEqual(extra, {});
  const style = new URL(mapStyleUrl);
  assert.equal(style.origin, 'https://api.maptiler.com');
  assert.equal(style.searchParams.get('key'), 'tiles & browser only');
  assert.deepEqual(personalAI, { provider: PROVIDER });
  assert.ok(!res.text.includes(AI_ENV.DEEPSEEK_API_KEY));
  const post = await request('/api/config', { method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.headers.allow, 'GET');
});

test('clinic search validates input, prioritizes healthcare and returns only normalized fields', async (t) => {
  const calls = [];
  const { request } = await start(t, {
    env: { NOMINATIM_EMAIL: 'app@example.invalid' },
    fetchImpl: async (url, options) => {
      calls.push({ url: new URL(url), options });
      return Response.json([
        { type: 'residential', class: 'highway', lat: '56.4', lon: '24.3', display_name: 'Snow Road, Riga', osm_id: 45 },
        { type: 'hospital', name: 'North Hospital', lat: '56.9', lon: '24.1', display_name: 'North Hospital, Riga', extratags: { secret: 'drop this' } },
        { type: 'clinic', name: 'South Clinic', lat: '56.8', lon: '24.0', display_name: `South Clinic, ${'x'.repeat(400)}` },
        { type: 'restaurant', name: 'Restaurant', lat: '50', lon: '20', display_name: 'Restaurant, Riga' },
        { type: 'clinic', name: 'Bad coordinates', lat: '90.01', lon: '24', display_name: 'Bad Clinic' },
        { type: 'house', name: 'Blank coordinates', lat: '', lon: '24', display_name: 'Bad House' },
        null,
      ]);
    },
  });
  for (const path of ['/api/clinics', '/api/clinics?q=a', '/api/clinics?q=++', '/api/clinics?q=%00ab', '/api/clinics?q=%ffab', '/api/clinics?q=riga&q=vilnius', '/api/clinics?q=Riga&format=xml', `/api/clinics?q=${'x'.repeat(121)}`]) {
    assert.equal((await request(path)).status, 400, path);
  }
  assert.equal((await request('/api/clinics?q=Riga', { headers: { Origin: 'https://foreign.invalid' } })).status, 403);
  assert.equal(calls.length, 0);
  const res = await request('/api/clinics?q=++North++Riga++');
  assert.equal(res.status, 200);
  assert.deepEqual(res.json(), [
    { name: 'North Hospital', address: 'North Hospital, Riga', lat: 56.9, lon: 24.1 },
    { name: 'South Clinic', address: `South Clinic, ${'x'.repeat(306)}`, lat: 56.8, lon: 24 },
    { name: 'Snow Road', address: 'Snow Road, Riga', lat: 56.4, lon: 24.3 },
  ]);
  const cached = await request('/api/clinics?q=north+riga');
  assert.deepEqual(cached.json(), res.json());
  assert.equal(calls.length, 1);
  const [{ url, options }] = calls;
  assert.equal(url.origin, 'https://nominatim.openstreetmap.org');
  assert.equal(url.pathname, '/search');
  assert.equal(url.searchParams.get('q'), 'North Riga');
  assert.equal(url.searchParams.get('format'), 'jsonv2');
  assert.match(options.headers['User-Agent'], /WinterVisitCompanion\/1\.0.*app@example\.invalid/);
  assert.equal(options.redirect, 'error');
  assert.ok(options.signal instanceof AbortSignal);
});

test('clinic searches share in-flight duplicates, serialize across clients, and start at most once per second', async (t) => {
  let active = 0;
  let maxActive = 0;
  const starts = [];
  const { request } = await start(t, {
    fetchImpl: async (url) => {
      starts.push({ time: performance.now(), query: url.searchParams.get('q') });
      maxActive = Math.max(maxActive, ++active);
      await delay(70);
      active--;
      return Response.json([]);
    },
  });
  const results = await Promise.all(['/api/clinics?q=Riga', '/api/clinics?q=riga', '/api/clinics?q=Vilnius'].map((path) => request(path)));
  assert.deepEqual(results.map((res) => res.status), [200, 200, 200]);
  assert.equal(starts.length, 2);
  assert.deepEqual(starts.map(({ query }) => query.toLowerCase()).sort(), ['riga', 'vilnius']);
  assert.equal(maxActive, 1);
  assert.ok(starts[1].time - starts[0].time >= 1000, 'global one-second gap');
});

test('clinic cache expires entries and evicts the least recently used entry when full', async (t) => {
  const realNow = performance.now.bind(performance);
  let shift = 0;
  t.mock.method(performance, 'now', () => realNow() + shift);
  const queries = [];
  const { request } = await start(t, {
    fetchImpl: async (url) => {
      queries.push(url.searchParams.get('q'));
      return Response.json([]);
    },
  });
  async function search(q) {
    shift += 1100;
    assert.equal((await request(`/api/clinics?q=${q}`)).status, 200);
  }
  for (let i = 0; i < 80; i++) await search(`place${i}`);
  await search('place0'); // Keep the oldest entry by touching it before eviction.
  await search('overflow');
  await search('place0');
  assert.equal(queries.filter((q) => q === 'place0').length, 1);
  await search('place1');
  assert.equal(queries.filter((q) => q === 'place1').length, 2);
  shift += 15 * 60_000;
  await search('place0');
  assert.equal(queries.filter((q) => q === 'place0').length, 2);
});

test('upstream clinic errors do not expose upstream messages', async (t) => {
  const { request } = await start(t, {
    fetchImpl: async () => new Response('upstream private details', { status: 429 }),
  });
  const res = await request('/api/clinics?q=Riga');
  assert.equal(res.status, 502);
  assert.deepEqual(res.json(), { error: 'Clinic search is temporarily unavailable.' });
});

test('personal summary rejects missing or mismatched origins, non-POST methods and query strings', async (t) => {
  let called = 0;
  const { request, origin } = await start(t, { env: AI_ENV, fetchImpl: async () => { called++; return completion(SAMPLE_SUMMARY); } });
  for (const method of ['GET', 'OPTIONS']) {
    const res = await request(PERSONAL_PATH, { method });
    assert.equal(res.status, 405);
    assert.equal(res.headers.allow, 'POST');
    assert.equal(res.headers['access-control-allow-origin'], undefined);
  }
  for (const badOrigin of [undefined, 'null', 'https://external.invalid', 'http://127.0.0.1:1', origin + '/', [origin, origin]]) {
    const post = personalPost(origin);
    if (badOrigin === undefined) delete post.headers.Origin;
    else post.headers.Origin = badOrigin;
    assert.equal((await request(PERSONAL_PATH, post)).status, 403);
  }
  for (const site of ['cross-site', 'same-site', 'none', ['same-origin', 'same-origin']]) {
    assert.equal((await request(PERSONAL_PATH, personalPost(origin, PERSONAL_BODY, { 'Sec-Fetch-Site': site }))).status, 403);
  }
  for (const query of ['?', '?note=private']) {
    assert.equal((await request(`${PERSONAL_PATH}${query}`, personalPost(origin))).status, 400);
  }
  assert.equal(called, 0);
});

test('personal summary bounds and validates JSON before any upstream request', async (t) => {
  let called = 0;
  const { request, origin, port } = await start(t, { env: AI_ENV, fetchImpl: async () => { called++; return completion(SAMPLE_SUMMARY); } });
  const post = personalPost(origin);
  for (const headers of [
    { Origin: origin },
    { ...post.headers, 'Content-Type': 'text/plain' },
    { ...post.headers, 'Content-Type': 'application/json; charset=utf-16' },
    { ...post.headers, 'Content-Encoding': 'gzip' },
  ]) {
    assert.equal((await request(PERSONAL_PATH, { ...post, headers })).status, 415);
  }
  const largerThanLimit = 'x'.repeat(41 * 1024);
  const withLength = await request(PERSONAL_PATH, {
    ...post, headers: { ...post.headers, 'Content-Length': largerThanLimit.length }, body: largerThanLimit,
  });
  assert.equal(withLength.status, 413);
  assert.equal(withLength.headers.connection, 'close');
  assert.equal((await request(PERSONAL_PATH, { ...post, body: [largerThanLimit.slice(0, 2000), largerThanLimit.slice(2000)] })).status, 413);
  for (const body of ['', '{', Buffer.from([0x22, 0xff, 0x22])]) {
    assert.equal((await request(PERSONAL_PATH, { ...post, body })).status, 400);
  }
  const statuses = await Promise.all([
    new Promise((resolve, reject) => {
      const req = httpRequest({ hostname: '127.0.0.1', port, path: PERSONAL_PATH, method: 'POST', headers: post.headers, agent: false }, (res) => {
        res.resume();
        res.on('end', () => { req.destroy(); resolve(res.statusCode); });
      });
      req.on('error', reject);
      req.setTimeout(6000, () => req.destroy(new Error('Body timeout did not fire')));
      req.write('{'); // Never finish the chunked body.
    }),
    request(PERSONAL_PATH, { ...post, body: '{} trailing' }).then((res) => res.status),
  ]);
  assert.deepEqual(statuses, [408, 400]);
  assert.equal(called, 0);
});

test('personal summary requires explicit consent and accepts only bounded, unique notes and the pinned provider', async (t) => {
  let called = 0;
  const { request, origin } = await start(t, { env: AI_ENV, fetchImpl: async () => { called++; return completion(SAMPLE_SUMMARY); } });
  const note = SELECTED_NOTES[0];
  const withNote = (fields) => ({ ...PERSONAL_BODY, notes: [{ ...note, ...fields }] });
  const invalid = [
    null, [], {},
    { ...PERSONAL_BODY, consent: false },
    { ...PERSONAL_BODY, consent: 'true' },
    { ...PERSONAL_BODY, provider: 'https://api.deepseek.com' },
    { ...PERSONAL_BODY, provider: 'old-gateway.invalid' },
    { ...PERSONAL_BODY, profile: 'never forward' },
    { ...PERSONAL_BODY, notes: [] },
    { ...PERSONAL_BODY, notes: Array(7).fill(note) },
    { ...PERSONAL_BODY, notes: [note, note] },
    { ...PERSONAL_BODY, notes: [{ ref: note.ref, text: note.text }] },
    withNote({ ref: 'd1' }), withNote({ ref: 'n7' }), withNote({ ref: ['n1'] }),
    withNote({ text: '' }), withNote({ text: ' \n ' }), withNote({ text: 'x'.repeat(1501) }),
    withNote({ text: '\u0000not a note' }), withNote({ text: '\ud800' }),
    withNote({ question: 123 }), withNote({ question: 'x'.repeat(601) }),
    withNote({ date: '2026-01-10' }), withNote({ id: 'local-id' }),
  ];
  for (const body of invalid) {
    const res = await request(PERSONAL_PATH, personalPost(origin, body));
    assert.equal(res.status, 400, JSON.stringify(body)?.slice(0, 160));
    assert.ok(!res.text.includes('never forward'));
  }
  assert.equal(called, 0);
});

test('personal summary sends only selected notes on one bounded, non-cached official request per submission', async (t) => {
  const calls = [];
  const { request, origin } = await start(t, {
    env: AI_ENV,
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      await delay(20);
      return completion(SAMPLE_SUMMARY);
    },
  });
  const post = () => request(PERSONAL_PATH, personalPost(origin, PERSONAL_BODY, {
    'Content-Type': 'application/json; charset=UTF-8', 'Sec-Fetch-Site': 'same-origin', Cookie: 'user=NEVER_FORWARD',
  }));
  const results = await Promise.all([post(), post()]);
  results.push(await post());
  for (const res of results) {
    assert.equal(res.status, 200);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.deepEqual(res.json(), SAMPLE_SUMMARY);
  }
  assert.equal(calls.length, results.length);
  for (const { url, options } of calls) {
    assert.equal(url.href, 'https://api.deepseek.com/v1/chat/completions');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.headers.Authorization, `Bearer ${AI_ENV.DEEPSEEK_API_KEY}`);
    const payload = JSON.parse(options.body);
    assert.equal(payload.model, AI_ENV.DEEPSEEK_MODEL);
    assert.deepEqual(payload.response_format, { type: 'json_object' });
    assert.equal(payload.stream, false);
    assert.ok(Number.isInteger(payload.max_tokens) && payload.max_tokens > 0 && payload.max_tokens <= 4500);
    assert.deepEqual(payload.messages.map(({ role }) => role), ['system', 'user']);
    assert.match(payload.messages[0].content, /simple English/);
    assert.deepEqual(JSON.parse(payload.messages[1].content), SELECTED_NOTES);
    assert.ok(!options.body.includes('NEVER_FORWARD'));
    assert.ok(!Object.hasOwn(options.headers, 'Cookie'));
  }
});

test('personal summary supports both official base paths and the note-count and text bounds', async (t) => {
  for (const base of [undefined, 'https://api.deepseek.com/', 'https://api.deepseek.com/v1']) {
    await t.test(String(base), async (t) => {
      const urls = [];
      const { request, origin } = await start(t, {
        env: { ...AI_ENV, DEEPSEEK_BASE_URL: base },
        fetchImpl: async (url, options) => {
          urls.push(url.href);
          const notes = JSON.parse(JSON.parse(options.body).messages[1].content);
          return completion({ overview: 'Discuss notes.', timeline: notes.map(({ ref }) => ({ text: 'Check note.', noteIds: [ref] })), patterns: [], questions: [] });
        },
      });
      for (const count of [1, 6]) {
        const notes = Array.from({ length: count }, (_, i) => ({ ref: `n${i + 1}`, text: '文'.repeat(1500), question: '文'.repeat(600) }));
        const res = await request(PERSONAL_PATH, personalPost(origin, { ...PERSONAL_BODY, notes }));
        assert.equal(res.status, 200);
        assert.equal(res.json().timeline.length, count);
      }
      assert.deepEqual(urls, Array(2).fill(`https://${PROVIDER}${base?.endsWith('/v1') ? '/v1' : ''}/chat/completions`));
    });
  }
});

test('approved gateway is disclosed and consent must name it', async (t) => {
  const requests = [];
  const { request, origin } = await start(t, {
    env: { ...AI_ENV, DEEPSEEK_BASE_URL: 'https://codexcode.tech/v1' },
    fetchImpl: async (url, options) => { requests.push({ url, options }); return completion(SAMPLE_SUMMARY); },
  });
  assert.deepEqual((await request('/api/config')).json().personalAI, { provider: 'codexcode.tech' });
  assert.equal((await request(PERSONAL_PATH, personalPost(origin))).status, 400);
  const selected = { ...PERSONAL_BODY, provider: 'codexcode.tech' };
  assert.equal((await request(PERSONAL_PATH, personalPost(origin, { ...selected, consent: false }))).status, 400);
  assert.equal(requests.length, 0);
  const res = await request(PERSONAL_PATH, personalPost(origin, selected));
  assert.equal(res.status, 200);
  assert.deepEqual(res.json(), SAMPLE_SUMMARY);
  assert.equal(requests.length, 1);
  const [{ url, options }] = requests;
  assert.equal(url.href, 'https://codexcode.tech/v1/chat/completions');
  assert.equal(options.redirect, 'error');
  assert.deepEqual(JSON.parse(JSON.parse(options.body).messages[1].content), SELECTED_NOTES);
});

test('disabled or misconfigured personal AI fails closed without contacting an upstream', async (t) => {
  const configs = [
    ['no opt-in', { ALLOW_PERSONAL_AI: undefined }],
    ['non-exact opt-in', { ALLOW_PERSONAL_AI: 'TRUE' }],
    ['no key', { DEEPSEEK_API_KEY: '' }],
    ['invalid key', { DEEPSEEK_API_KEY: 'key\nnot a key' }],
    ...[
      '', 'https://deepseek.invalid/v1/', 'http://localhost:4000', 'http://api.deepseek.com', 'https://api.deepseek.com.evil.invalid',
      'https://api.deepseek.com@evil.invalid', 'https://user@api.deepseek.com', 'https://api.deepseek.com:444',
      'https://api.deepseek.com/proxy/v1', 'https://api.deepseek.com?x=1', 'https://api.deepseek.com#fragment',
    ].map((base) => [base || 'empty base URL', { DEEPSEEK_BASE_URL: base }]),
  ];
  for (const [name, override] of configs) {
    await t.test(name, async (t) => {
      let called = 0;
      const { request, origin } = await start(t, { env: { ...AI_ENV, ...override }, fetchImpl: async () => { called++; } });
      assert.deepEqual((await request('/api/config')).json(), { mapStyleUrl: null, personalAI: null });
      assert.equal((await request(PERSONAL_PATH, personalPost(origin))).status, 503);
      assert.equal(called, 0);
    });
  }
});

test('personal summary cancels the provider request on client disconnect or deadline', async (t) => {
  await t.test('disconnect', async (t) => {
    let notifyStarted;
    const started = new Promise((resolve) => { notifyStarted = resolve; });
    const { origin, port } = await start(t, {
      env: AI_ENV,
      fetchImpl: async (url, { signal }) => {
        notifyStarted(signal);
        await once(signal, 'abort');
        throw signal.reason;
      },
    });
    const { body, ...options } = personalPost(origin);
    const req = httpRequest({ hostname: '127.0.0.1', port, path: PERSONAL_PATH, agent: false, ...options });
    req.on('error', () => {});
    req.end(body);
    const signal = await started;
    const aborted = once(signal, 'abort', { signal: AbortSignal.timeout(2000) });
    req.destroy();
    await aborted;
    assert.equal(signal.aborted, true);
  });
  await t.test('deadline', async (t) => {
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    const timeout = t.mock.method(AbortSignal, 'timeout', (ms) => realTimeout(ms === 55_000 ? 25 : ms));
    let called = 0;
    const { request, origin } = await start(t, {
      env: AI_ENV,
      fetchImpl: async (url, { signal }) => {
        called++;
        return new Response(new ReadableStream({
          start(controller) { signal.addEventListener('abort', () => controller.error(signal.reason), { once: true }); },
        }));
      },
    });
    assert.equal((await request(PERSONAL_PATH, personalPost(origin))).status, 502);
    assert.ok(timeout.mock.calls.some(({ arguments: args }) => args[0] === 55_000));
    assert.equal(called, 1);
  });
});

test('malformed or rejected personal summaries fail closed without automatic retries or leaking provider errors', async (t) => {
  const cases = [
    ['unexpected shape', () => completion({ ...SAMPLE_SUMMARY, extra: 'bad' })],
    ['long overview', () => completion({ ...SAMPLE_SUMMARY, overview: 'x'.repeat(601) })],
    ['too many entries', () => completion({ ...SAMPLE_SUMMARY, patterns: Array(7).fill(SAMPLE_SUMMARY.patterns[0]) })],
    ['unselected citations', () => completion({ ...SAMPLE_SUMMARY, questions: [{ text: 'Something', noteIds: ['n2'] }] })],
    ['duplicate citations', () => completion({ ...SAMPLE_SUMMARY, questions: [{ text: 'Something', noteIds: ['n1', 'n1'] }] })],
    ['empty citations', () => completion({ ...SAMPLE_SUMMARY, questions: [{ text: 'Something', noteIds: [] }] })],
    ['missing selected citations', () => completion({ ...SAMPLE_SUMMARY, timeline: SAMPLE_SUMMARY.timeline.slice(0, 2) })],
    ['truncated completion', () => completion(SAMPLE_SUMMARY, 'length')],
    ['invalid JSON mode content', () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'not json' } }] })],
    ['oversized response', () => new Response('x'.repeat(49 * 1024))],
    ['redirect', () => Response.redirect('https://elsewhere.invalid')],
    ['upstream error', () => new Response('private upstream details', { status: 429, headers: { 'Retry-After': '20' } })],
    ['network error', () => { throw new Error('private upstream details'); }],
  ];
  for (const [name, response] of cases) {
    await t.test(name, async (t) => {
      let attempts = 0;
      const { request, origin } = await start(t, { env: AI_ENV, fetchImpl: async () => { attempts++; return response(); } });
      for (let i = 1; i <= 2; i++) {
        const res = await request(PERSONAL_PATH, personalPost(origin));
        assert.equal(res.status, 502);
        assert.deepEqual(res.json(), { error: 'The summary could not be made.' });
        assert.equal(res.headers['retry-after'], undefined);
        assert.equal(attempts, i);
      }
    });
  }
});
