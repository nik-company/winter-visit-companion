const DEFAULT_OSRM_FOOT = 'https://routing.openstreetmap.de/routed-foot';
const DEFAULT_OVERPASS = 'https://overpass-api.de/api/interpreter';
const USER_AGENT = 'WinterVisitCompanion/1.0 (local clinic walking route planner)';
const NEARBY_RADIUS_M = 250;
const OVERPASS_RESULT_LIMIT = 120;
const CANDIDATE_LIMIT = 6;
const MAX_DIRECT_DISTANCE_M = 1000;
const MAX_WALK_DISTANCE_M = 5000;
const MAX_SNAP_M = 75;
const MAX_ROUTE_POINTS = 2048;
const PROVIDER_INTERVAL_MS = 1000;
const PROVIDER_PENDING_LIMIT = 3;
const PUBLIC_OVERPASS_DAILY_LIMIT = 90;
const DAY_MS = 24 * 60 * 60_000;
const CACHE_LIMIT = 64;
const EARTH_RADIUS_M = 6371008.8;
const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const ENTRANCE_TAGS = ['yes', 'main', 'secondary', 'public'];
const PUBLIC_ACCESS = new Set(['yes', 'permissive', 'public', 'designated']);
const HEADERS = Object.freeze({ Accept: 'application/json', 'User-Agent': USER_AGENT });

function providerUrl(value, fallback) {
  try {
    const url = new URL(value?.trim() || fallback);
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if ((url.protocol === 'https:' || (url.protocol === 'http:' && loopback)) &&
        !url.username && !url.password && !url.search && !url.hash) return url;
  } catch { /* An invalid override does not fall back to a public service. */ }
  return null;
}

function isPoint(lon, lat) {
  return Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lon) && Math.abs(lon) <= 180;
}

function readCoordinates(HttpError, query, keys) {
  const params = new URLSearchParams(query);
  if (params.size !== keys.length || keys.some((key) => params.getAll(key).length !== 1)) {
    throw new HttpError(400, `Supply exactly these coordinates: ${keys.join(', ')}.`);
  }
  const coordinates = keys.map((key) => {
    const raw = params.get(key);
    return raw.length <= 32 && DECIMAL.test(raw) ? Number(raw) : NaN;
  });
  for (let i = 0; i < coordinates.length; i += 2) {
    if (!isPoint(coordinates[i + 1], coordinates[i])) throw new HttpError(400, 'Invalid latitude or longitude.');
  }
  return coordinates;
}

function metersBetween([lon1, lat1], [lon2, lat2]) {
  const radians = Math.PI / 180;
  const h = Math.sin((lat2 - lat1) * radians / 2) ** 2 + Math.cos(lat1 * radians) * Math.cos(lat2 * radians) *
    Math.sin((lon2 - lon1) * radians / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(Math.min(1, h)));
}

function retryMs(value) {
  if (!value) return 0;
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(ms) ? Math.min(ms, 24 * 60 * 60_000) : 0;
}

function makeProvider(HttpError, label, ttlMs, load, dailyLimit = 0) {
  const pending = new Map();
  const cache = new Map();
  const requestStarts = [];
  let queue = Promise.resolve();
  let nextStart = 0;
  let blockedUntil = 0;
  let failures = 0;
  let unavailableStatus = 502;
  const retryAfter = (ms) => ({ 'Retry-After': String(Math.max(1, Math.ceil(ms / 1000))) });
  const unavailable = () => new HttpError(unavailableStatus, `${label} is temporarily unavailable. Try again shortly.`,
    retryAfter(blockedUntil - performance.now()));

  return async (key, ...args) => {
    const now = performance.now();
    const cached = cache.get(key);
    cache.delete(key);
    if (cached?.expires > now) {
      cache.set(key, cached);
      return cached.value;
    }
    if (pending.has(key)) return pending.get(key);
    if (now < blockedUntil) throw unavailable();
    if (pending.size >= PROVIDER_PENDING_LIMIT) {
      throw new HttpError(429, `${label} is busy. Try again shortly.`, retryAfter(PROVIDER_INTERVAL_MS));
    }
    const work = queue.then(async () => {
      if (performance.now() < blockedUntil) throw unavailable();
      while (performance.now() < nextStart) await new Promise((resolve) => setTimeout(resolve, Math.ceil(nextStart - performance.now())));
      const start = performance.now();
      if (dailyLimit) {
        while (requestStarts.length && requestStarts[0] + DAY_MS <= start) requestStarts.shift();
        if (requestStarts.length >= dailyLimit) {
          throw new HttpError(429, `${label} has reached its daily limit.`, retryAfter(requestStarts[0] + DAY_MS - start));
        }
        requestStarts.push(start);
      }
      nextStart = start + PROVIDER_INTERVAL_MS;
      let value;
      try {
        value = await load(...args);
        failures = 0;
      } catch (error) {
        unavailableStatus = [406, 429, 503].includes(error?.status) ? 503 : 502;
        const cooldown = Math.min(120_000, ([406, 429].includes(error?.status) ? 30_000 : 10_000) * (2 ** failures));
        failures = Math.min(4, failures + 1);
        blockedUntil = performance.now() + Math.max(cooldown, retryMs(error?.headers?.['Retry-After']));
        throw unavailable();
      }
      cache.set(key, { expires: performance.now() + ttlMs, value });
      if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
      return value;
    }).finally(() => pending.delete(key));
    pending.set(key, work);
    queue = work.catch(() => {});
    return work;
  };
}

function nearbyQuery(lat, lon) {
  const latDelta = NEARBY_RADIUS_M / EARTH_RADIUS_M * 180 / Math.PI;
  const south = Math.max(-90, lat - latDelta);
  const north = Math.min(90, lat + latDelta);
  const wrap = (value) => value < -180 ? value + 360 : value > 180 ? value - 360 : value;
  const lonDelta = south === -90 || north === 90 ? 180 : Math.asin(
    Math.sin(latDelta * Math.PI / 180) / Math.cos(lat * Math.PI / 180),
  ) * 180 / Math.PI;
  const west = lonDelta === 180 ? -180 : wrap(lon - lonDelta);
  const east = lonDelta === 180 ? 180 : wrap(lon + lonDelta);
  const bbox = [south, west, north, east].map((part) => part.toFixed(7)).join(',');
  const entrances = ENTRANCE_TAGS.join('|');
  const limit = OVERPASS_RESULT_LIMIT / 3;
  return `[out:json][timeout:8][maxsize:8388608][bbox:${bbox}];(` +
    `node["highway"="bus_stop"];nw["public_transport"="platform"];node["railway"="tram_stop"];` +
    `);out center ${limit};` +
    `nw["amenity"="parking"];out center ${limit};` +
    `node["entrance"~"^(${entrances})$"];out ${limit};`;
}

function eligibleAccess(tags, kind) {
  const parking = kind === 'parking';
  const modes = ['access', 'foot', ...(parking ? ['vehicle', 'motor_vehicle', 'motorcar'] : [])];
  return modes.every((key) => {
    const access = tags[key];
    return (access === undefined || PUBLIC_ACCESS.has(access)) && !tags[`${key}:conditional`];
  }) && !['yes', 'designated', 'only'].includes(tags.emergency) &&
    (kind === 'stops' || (!tags.service || tags.service === 'no')) &&
    (!parking || !['private', 'service', 'emergency'].includes(tags.parking));
}

function normalizeNearby(raw, target) {
  if (!Array.isArray(raw?.elements) || raw.remark) throw new Error('Incomplete Overpass response.');
  const groups = { stops: [], parking: [], entrances: [] };
  for (const item of raw.elements.slice(0, OVERPASS_RESULT_LIMIT)) {
    if (!['node', 'way'].includes(item?.type) || !item.tags) continue;
    const { tags } = item;
    // Overpass way centers are approximations, not entrances or driveways.
    const { lat, lon } = (item.type === 'node' ? item : item.center) ?? {};
    if (!isPoint(lon, lat)) continue;
    const distance = metersBetween(target, [lon, lat]);
    if (distance > NEARBY_RADIUS_M) continue;
    const node = item.type === 'node';
    const transit = node && tags.highway === 'bus_stop' ? 'Bus stop' :
      node && tags.railway === 'tram_stop' ? 'Tram stop' : tags.public_transport === 'platform' ? 'Transit stop' : null;
    const cleanName = typeof tags.name === 'string' ? tags.name.replace(/[\p{Cc}\p{Cs}]/gu, ' ').trim().slice(0, 120) : '';
    function add(kind, fallback) {
      if (eligibleAccess(tags, kind)) groups[kind].push({ name: cleanName || fallback, lat, lon, distance, named: Boolean(cleanName) });
    }
    if (transit) add('stops', transit);
    if (tags.amenity === 'parking') add('parking', 'Parking');
    if (node && ENTRANCE_TAGS.includes(tags.entrance)) add('entrances', tags.entrance === 'main' ? 'Main entrance' : 'Entrance');
  }
  for (const kind of Object.keys(groups)) {
    const seen = new Set();
    groups[kind] = groups[kind].sort((a, b) => a.distance - b.distance || Number(b.named) - Number(a.named))
      .filter(({ lat, lon }) => {
        const key = `${lat},${lon}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }).slice(0, CANDIDATE_LIMIT).map(({ name, lat, lon }) => ({ name, lat, lon }));
  }
  return groups;
}

function normalizeRoute(raw, from, to) {
  if (raw?.code === 'NoRoute' || raw?.code === 'NoSegment') return null;
  const route = raw?.routes?.[0];
  const coordinates = route?.geometry?.coordinates;
  const distance = route?.distance;
  if (raw?.code !== 'Ok' || route?.geometry?.type !== 'LineString' || !Array.isArray(coordinates) ||
      coordinates.length < 2 || coordinates.length > MAX_ROUTE_POINTS || !Number.isFinite(distance) || distance < 0 ||
      !coordinates.every((point) => Array.isArray(point) && point.length === 2 && isPoint(...point))) {
    throw new Error('Invalid routing response.');
  }
  // Do not silently connect the selection to a distant snapped path or draw a fallback line.
  if (distance === 0 || distance > MAX_WALK_DISTANCE_M || metersBetween(from, coordinates[0]) > MAX_SNAP_M ||
      metersBetween(to, coordinates.at(-1)) > MAX_SNAP_M) return null;
  return { distance, coordinates };
}

export function makeRouting({ env, fetchImpl, upstreamJson, HttpError }) {
  const worldOverpass = providerUrl(env.OVERPASS_URL, DEFAULT_OVERPASS);
  const regionalSetting = env.OVERPASS_URL?.trim() ? undefined : env.OVERPASS_OMSK_URL?.trim();
  const omskOverpass = regionalSetting ? providerUrl(regionalSetting) : undefined;
  const osrm = providerUrl(env.OSRM_FOOT_BASE_URL, DEFAULT_OSRM_FOOT);
  const nearbyProviders = new Map();
  for (const endpoint of [worldOverpass, omskOverpass]) {
    if (!endpoint || nearbyProviders.has(endpoint.origin)) continue;
    const isPublicDefault = endpoint.hostname === 'overpass-api.de';
    nearbyProviders.set(endpoint.origin, makeProvider(HttpError, 'Nearby lookup', 15 * 60_000, async (target, lat, lon) => {
      const url = new URL(target);
      url.searchParams.set('data', nearbyQuery(lat, lon));
      const raw = await upstreamJson(fetchImpl, url, { headers: HEADERS }, (isPublicDefault ? 96 : 256) * 1024, 10_000);
      return normalizeNearby(raw, [lon, lat]);
    }, isPublicDefault ? PUBLIC_OVERPASS_DAILY_LIMIT : 0));
  }
  const walkingRoute = makeProvider(HttpError, 'Walking routing', 5 * 60_000, async (from, to) => {
    const url = new URL(osrm);
    // FOSSGIS selects the foot graph by deployment path, not the OSRM profile segment.
    const points = [from, to].map((point) => point.map((part) => part.toFixed(7)).join(',')).join(';');
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/route/v1/driving/${points}`;
    url.search = new URLSearchParams({ geometries: 'geojson', overview: 'full', steps: 'false', radiuses: `${MAX_SNAP_M};${MAX_SNAP_M}` });
    const raw = await upstreamJson(fetchImpl, url, { headers: HEADERS }, 192 * 1024, 6000, 400);
    return normalizeRoute(raw, from, to);
  });

  return new Map([
    ['/api/nearby', async (query) => {
      const [lat, lon] = readCoordinates(HttpError, query, ['lat', 'lon']);
      const inOmsk = lat >= 54.8 && lat <= 55.2 && lon >= 73.05 && lon <= 73.7;
      const endpoint = inOmsk && regionalSetting ? omskOverpass : worldOverpass;
      if (!endpoint) throw new HttpError(503, 'Nearby lookup is not configured.');
      return nearbyProviders.get(endpoint.origin)(`${endpoint.href};${lat},${lon}`, endpoint, lat, lon);
    }],
    ['/api/walking-route', async (query) => {
      const [fromLat, fromLon, toLat, toLon] = readCoordinates(HttpError, query, ['fromLat', 'fromLon', 'toLat', 'toLon']);
      const from = [fromLon, fromLat];
      const to = [toLon, toLat];
      const gap = metersBetween(from, to);
      if (gap > MAX_DIRECT_DISTANCE_M) throw new HttpError(400, 'Choose points within 1 km of each other.');
      if (gap < 0.5) throw new HttpError(400, 'Choose two different points for the walking route.');
      if (!osrm) throw new HttpError(503, 'Walking routing is not configured.');
      const result = await walkingRoute(`${from};${to}`, from, to);
      if (!result) throw new HttpError(404, 'No mapped walking route was found between these points.');
      return result;
    }],
  ]);
}
