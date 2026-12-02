import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from '../server.mjs';

const NEARBY = '/api/nearby?lat=56.95&lon=24.10';
const WALK = '/api/walking-route?fromLat=56.95&fromLon=24.1&toLat=56.951&toLon=24.101';
const POINTS = [[24.1, 56.95], [24.1005, 56.9502], [24.101, 56.951]];

async function start(t, { env = {}, fetchImpl = () => assert.fail('Unexpected upstream request') } = {}) {
  const server = createServer({ env, fetchImpl });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, request: (path, init) => fetch(origin + path, init) };
}

function fakeClock(t) {
  const realNow = performance.now.bind(performance);
  let shift = 0;
  t.mock.method(performance, 'now', () => realNow() + shift);
  return (ms) => { shift += ms; };
}

function node(lat, lon, tags) {
  return { type: 'node', lat, lon, tags };
}

function way(lat, lon, tags) {
  return { type: 'way', center: { lat, lon }, tags };
}

function successfulRoute(coordinates = POINTS, distance = 132.5) {
  return Response.json({ code: 'Ok', routes: [{ distance, duration: 96, geometry: { type: 'LineString', coordinates } }] });
}

test('routing APIs reject other methods, cross-origin requests and invalid coordinates before upstream access', async (t) => {
  let calls = 0;
  const { request } = await start(t, { fetchImpl: () => { calls++; throw new Error('Unexpected upstream'); } });
  for (const path of [NEARBY, WALK]) {
    const post = await request(path, { method: 'POST' });
    assert.equal(post.status, 405);
    assert.equal(post.headers.get('allow'), 'GET');
    assert.equal((await request(path, { method: 'HEAD' })).status, 405);
    for (const headers of [
      { Origin: 'https://outside.invalid' }, { Origin: 'null' }, { 'Sec-Fetch-Site': 'same-site' }, { 'Sec-Fetch-Site': 'cross-site' },
    ]) assert.equal((await request(path, { headers })).status, 403);
  }
  for (const path of [
    '/api/nearby?lat=56.95', '/api/nearby?lat=&lon=24', '/api/nearby?lat=NaN&lon=24', '/api/nearby?lat=0x12&lon=24',
    '/api/nearby?lat=56&lon=1e999', '/api/nearby?lat=90.01&lon=24', '/api/nearby?lat=56&lon=-181',
    '/api/nearby?lat=56&lon=24&lat=57', '/api/nearby?lat=56&lon=24&radius=500', '/api/nearby?lat=56%3Bnode&lon=24',
    '/api/walking-route?fromLat=56.95&fromLon=24.1&toLat=56.99&toLon=24.101',
    '/api/walking-route?fromLat=56.95&fromLon=24.1&toLat=56.95&toLon=24.1', `${WALK}&profile=car`,
  ]) {
    const response = await request(path);
    assert.equal(response.status, 400, path);
    assert.equal(typeof (await response.json()).error, 'string');
  }
  assert.equal((await request('/routing-server.mjs')).status, 404);
  assert.equal(calls, 0);
});

test('the route planner module is served from the static allowlist', async (t) => {
  const { request } = await start(t);
  const response = await request('/route-planner.mjs');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /javascript/);
  assert.equal((await request('/public/route-planner.mjs')).status, 404);
});

test('nearby sends one bounded Overpass query and returns sorted, filtered points without raw metadata', async (t) => {
  const calls = [];
  const { request, origin } = await start(t, { fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return Response.json({ elements: [
      node(56.951, 24.101, { highway: 'bus_stop', name: 'North stop' }),
      node(56.9502, 24.1, { highway: 'bus_stop' }),
      node(56.9502, 24.1, { highway: 'bus_stop', name: '  Main\nstop  ' }),
      way(56.9505, 24.1, { public_transport: 'platform', name: 'Platform', note: 'Not returned' }),
      way(56.951, 24.1, { amenity: 'parking', access: 'yes', name: 'Visitor parking' }),
      node(56.9501, 24.1, { amenity: 'parking', parking: 'surface' }),
      node(56.9502, 24.1, { amenity: 'parking', access: 'private' }),
      node(56.9503, 24.1, { amenity: 'parking', motor_vehicle: 'customers' }),
      node(56.9504, 24.1, { amenity: 'parking', 'access:conditional': 'private @ (Mo)' }),
      node(56.9505, 24.1, { amenity: 'parking', emergency: 'yes' }),
      node(56.9501, 24.1, { entrance: 'main' }),
      node(56.9502, 24.1, { entrance: 'yes', service: 'delivery' }),
      node(56.9503, 24.1, { entrance: 'service' }),
      node(56.9504, 24.1, { entrance: 'emergency' }),
      node(56.9505, 24.1, { entrance: 'public', foot: 'no' }),
      way(56.9507, 24.1, { entrance: 'yes' }),
      node(56.9521, 24.102, { entrance: 'yes', name: 'Outside the circle but inside bounding box' }),
      node(57.0, 24.1, { amenity: 'parking' }),
      node(56.9501, '24.1', { amenity: 'parking' }),
      { type: 'relation', center: { lat: 56.95, lon: 24.1 }, tags: { amenity: 'parking' } },
    ] });
  } });
  const first = await request(NEARBY, { headers: { Origin: origin, Cookie: 'do-not-forward' } });
  assert.equal(first.status, 200);
  const result = await first.json();
  assert.deepEqual(result, {
    stops: [
      { name: 'Main stop', lat: 56.9502, lon: 24.1 },
      { name: 'Platform', lat: 56.9505, lon: 24.1 },
      { name: 'North stop', lat: 56.951, lon: 24.101 },
    ],
    parking: [{ name: 'Parking', lat: 56.9501, lon: 24.1 }, { name: 'Visitor parking', lat: 56.951, lon: 24.1 }],
    entrances: [{ name: 'Main entrance', lat: 56.9501, lon: 24.1 }],
  });
  assert.deepEqual(await (await request('/api/nearby?lon=24.1&lat=56.9500')).json(), result);
  assert.equal(calls.length, 1);
  const [{ url, options }] = calls;
  assert.equal(url.origin + url.pathname, 'https://overpass-api.de/api/interpreter');
  assert.deepEqual([...url.searchParams.keys()], ['data']);
  const query = url.searchParams.get('data');
  assert.match(query, /^\[out:json\]\[timeout:[1-8]\]\[maxsize:\d+\]\[bbox:-?[\d.,-]+\];/);
  assert.match(query, /node\["entrance"~/);
  assert.match(query, /nw\["amenity"="parking"\]/);
  assert.doesNotMatch(query, /nwr|relation/);
  const [south, west, north, east] = query.match(/\[bbox:([^\]]+)\]/)[1].split(',').map(Number);
  assert.ok((north - south) * 111_195 < 600 && (east - west) * 111_195 * Math.cos(56.95 * Math.PI / 180) < 600);
  assert.match(options.headers['User-Agent'], /^WinterVisitCompanion\//);
  assert.equal(options.headers.Cookie, undefined);
  assert.equal(options.redirect, 'error');
  assert.ok(options.signal instanceof AbortSignal);
});

test('walking requests the foot graph and returns only validated full GeoJSON coordinates and meters', async (t) => {
  const calls = [];
  const { request } = await start(t, { fetchImpl: async (url, options) => {
    calls.push({ url, options });
    await delay(20);
    return successfulRoute();
  } });
  for (const response of await Promise.all([request(WALK), request(WALK)])) {
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { distance: 132.5, coordinates: POINTS });
  }
  assert.equal((await request(WALK)).status, 200);
  assert.equal(calls.length, 1);
  const [{ url, options }] = calls;
  assert.equal(url.origin, 'https://routing.openstreetmap.de');
  assert.match(url.pathname, /^\/routed-foot\/route\/v1\/driving\/24\.10*,56\.950*;24\.1010*,56\.9510*$/);
  assert.equal(url.searchParams.get('geometries'), 'geojson');
  assert.equal(url.searchParams.get('overview'), 'full');
  assert.equal(url.searchParams.get('steps'), 'false');
  assert.equal(url.searchParams.get('radiuses'), '75;75');
  assert.match(options.headers['User-Agent'], /^WinterVisitCompanion\//);
  assert.equal(options.redirect, 'error');
  assert.ok(options.signal instanceof AbortSignal);
});

test('route absence and distant snaps return an error without substitute geometry', async (t) => {
  const advance = fakeClock(t);
  let calls = 0;
  const outputs = [
    () => Response.json({ code: 'NoRoute', message: 'upstream details' }),
    () => Response.json({ code: 'NoSegment' }, { status: 400 }),
    () => successfulRoute([[24.105, 56.95], ...POINTS.slice(1)]),
    () => successfulRoute(POINTS, 5001),
  ];
  const { request } = await start(t, { fetchImpl: async () => outputs[calls++]() });
  for (let i = 0; i < outputs.length; ++i) {
    advance(1100);
    const path = WALK.replace('toLon=24.101', `toLon=${24.101 + i * 0.00001}`);
    for (let j = 0; j < 2; ++j) {
      const response = await request(path);
      assert.equal(response.status, 404);
      assert.deepEqual(await response.json(), { error: 'No mapped walking route was found between these points.' });
    }
  }
  assert.equal(calls, outputs.length, 'negative routes are cached');
});

test('oversized or malformed upstream content fails closed and prevents immediate retries', async (t) => {
  const bad = [
    ['geometry point cap', WALK, () => successfulRoute(Array(2049).fill(POINTS[0]))],
    ['invalid coordinate', WALK, () => successfulRoute([[24.1, 56.95], [24.1, '56.95']])],
    ['invalid distance', WALK, () => successfulRoute(POINTS, '132.5')],
    ['oversized body', WALK, () => new Response('x'.repeat(193 * 1024))],
    ['oversized Content-Length', NEARBY, () => new Response('{}', { headers: { 'Content-Length': String(257 * 1024) } })],
    ['malformed JSON', NEARBY, () => new Response('private upstream diagnostics')],
    ['partial Overpass result', NEARBY, () => Response.json({ elements: [], remark: 'private upstream diagnostics' })],
  ];
  for (const [name, path, output] of bad) await t.test(name, async (t) => {
    let calls = 0;
    const { request } = await start(t, { fetchImpl: async () => { calls++; return output(); } });
    for (let i = 0; i < 2; ++i) {
      const response = await request(path);
      assert.equal(response.status, 502);
      assert.equal(response.headers.get('retry-after'), '10');
      assert.match((await response.json()).error, /temporarily unavailable/);
    }
    assert.equal(calls, 1);
  });
});

test('only one upstream route is active, starts are one second apart and the queue is bounded', async (t) => {
  let release;
  const firstGate = new Promise((resolve) => { release = resolve; });
  let began;
  const firstStarted = new Promise((resolve) => { began = resolve; });
  const starts = [];
  let active = 0;
  const { request } = await start(t, { fetchImpl: async () => {
    assert.equal(++active, 1);
    starts.push(performance.now());
    if (starts.length === 1) {
      began();
      await firstGate;
    }
    active--;
    return successfulRoute();
  } });
  const first = request(WALK);
  await firstStarted;
  const rest = Array.from({ length: 3 }, (_, i) => request(WALK.replace('toLon=24.101', `toLon=24.1010${i + 1}`)));
  const throttled = await Promise.race(rest).finally(release);
  assert.equal(throttled.status, 429);
  assert.equal(throttled.headers.get('retry-after'), '1');
  const results = await Promise.all([first, ...rest]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 200, 200, 429]);
  assert.equal(starts.length, 3);
  assert.ok(starts[1] - starts[0] >= 1000 && starts[2] - starts[1] >= 1000);
});

test('upstream Retry-After is honored, repeated failures back off, and the other provider stays available', async (t) => {
  const advance = fakeClock(t);
  let attempts = 0;
  const { request } = await start(t, { fetchImpl: async (url) => {
    if (url.pathname.includes('/routed-foot/')) return successfulRoute();
    attempts++;
    if (attempts === 1) return new Response('private upstream diagnostics', { status: 429, headers: { 'Retry-After': '60' } });
    if (attempts === 2) return new Response('private upstream diagnostics', { status: 502 });
    return Response.json({ elements: [] });
  } });
  const failed = await request(NEARBY);
  assert.equal(failed.status, 503);
  assert.equal(failed.headers.get('retry-after'), '60');
  assert.match((await failed.json()).error, /temporarily unavailable/);
  assert.equal((await request(WALK)).status, 200);
  advance(45_000);
  assert.equal((await request(NEARBY.replace('24.10', '24.11'))).status, 503);
  assert.equal(attempts, 1);
  advance(15_001);
  const repeated = await request(NEARBY);
  assert.equal(repeated.status, 502);
  assert.equal(repeated.headers.get('retry-after'), '20');
  advance(20_001);
  const recovered = await request(NEARBY);
  assert.equal(recovered.status, 200);
  assert.deepEqual(await recovered.json(), { stops: [], parking: [], entrances: [] });
  assert.equal(attempts, 3);
});

test('the Overpass request has a timeout and an aborted upstream goes into cooldown', async (t) => {
  const realTimeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    assert.equal(ms, 10_000);
    return realTimeout(10);
  });
  let requests = 0;
  const { request } = await start(t, { fetchImpl: async (url, { signal }) => {
    requests++;
    await new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  } });
  const response = await request(NEARBY);
  assert.equal(response.status, 502);
  assert.equal(response.headers.get('retry-after'), '10');
  assert.equal((await request(NEARBY)).status, 502);
  assert.equal(requests, 1);
});

test('configured endpoints work independently, nearby is capped, and cache entries expire', async (t) => {
  const advance = fakeClock(t);
  const urls = [];
  const { request } = await start(t, {
    env: { OVERPASS_URL: 'https://overpass.invalid/custom/interpreter', OSRM_FOOT_BASE_URL: 'http://127.0.0.1:5000/custom-foot/' },
    fetchImpl: async (url) => {
      urls.push(url);
      if (url.hostname === '127.0.0.1') return successfulRoute();
      return Response.json({ elements: Array.from({ length: 12 }, (_, i) => node(56.9501 + i * 0.00001, 24.1, { entrance: 'yes' })) });
    },
  });
  assert.equal((await (await request(NEARBY)).json()).entrances.length, 6);
  assert.equal((await request(WALK)).status, 200);
  assert.equal((await request(NEARBY)).status, 200);
  assert.equal(urls.length, 2);
  advance(15 * 60_000 + 1);
  assert.equal((await request(NEARBY)).status, 200);
  assert.equal((await request(WALK)).status, 200);
  assert.equal(urls.length, 4);
  assert.equal(urls[0].origin + urls[0].pathname, 'https://overpass.invalid/custom/interpreter');
  assert.match(urls[1].href, /^http:\/\/127\.0\.0\.1:5000\/custom-foot\/route\/v1\/driving\//);
});

test('Omsk selects only its configured endpoint, with no fallback after a regional error', async (t) => {
  const urls = [];
  const { request } = await start(t, {
    env: { OVERPASS_OMSK_URL: 'https://regional.invalid/api-as/interpreter' },
    fetchImpl: async (url) => {
      urls.push(url.origin + url.pathname);
      return url.hostname === 'regional.invalid' ? new Response('Unavailable', { status: 502 }) : Response.json({ elements: [] });
    },
  });
  assert.equal((await request('/api/nearby?lat=54.989&lon=73.366')).status, 502);
  assert.equal((await request('/api/nearby?lat=55.2&lon=73.7')).status, 502);
  assert.equal((await request('/api/nearby?lat=55.201&lon=73.366')).status, 200);
  assert.deepEqual(urls, ['https://regional.invalid/api-as/interpreter', 'https://overpass-api.de/api/interpreter']);
});

test('explicit worldwide Overpass override takes precedence over the Omsk override', async (t) => {
  const urls = [];
  const { request } = await start(t, {
    env: { OVERPASS_URL: 'https://global.invalid/api/interpreter', OVERPASS_OMSK_URL: 'https://regional.invalid/api-as/interpreter' },
    fetchImpl: async (url) => {
      urls.push(url.origin + url.pathname);
      return Response.json({ elements: [] });
    },
  });
  assert.equal((await request('/api/nearby?lat=54.989&lon=73.366')).status, 200);
  assert.deepEqual(urls, ['https://global.invalid/api/interpreter']);
});

test('public default Overpass has a rolling request budget', async (t) => {
  const advance = fakeClock(t);
  let calls = 0;
  const { request } = await start(t, {
    fetchImpl: async () => { calls++; return Response.json({ elements: [] }); },
  });
  for (let i = 0; i < 90; ++i) {
    advance(1_100);
    const response = await request(`/api/nearby?lat=56.95&lon=${i}`);
    assert.equal(response.status, 200);
  }
  advance(1_100);
  const overBudget = await request('/api/nearby?lat=56.95&lon=90');
  assert.equal(overBudget.status, 429);
  assert.ok(Number(overBudget.headers.get('retry-after')) > 0);
  assert.equal((await request('/api/nearby?lat=56.95&lon=89')).status, 200, 'cache remains usable');
  assert.equal(calls, 90);
  advance(24 * 60 * 60_000);
  assert.equal((await request('/api/nearby?lat=56.95&lon=90')).status, 200);
  assert.equal(calls, 91);
});

test('invalid endpoint overrides return configuration errors without contacting public defaults', async (t) => {
  const { request } = await start(t, { env: { OVERPASS_URL: 'http://overpass.invalid/api', OSRM_FOOT_BASE_URL: 'https://user:pass@osrm.invalid/' } });
  assert.equal((await request(NEARBY)).status, 503);
  assert.equal((await request(WALK)).status, 503);
});
