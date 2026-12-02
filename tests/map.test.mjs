import test from 'node:test';
import assert from 'node:assert/strict';
import { mountClinicMap } from '../public/map.mjs';
import { mountRoutePlanner } from '../public/route-planner.mjs';

// Minimal DOM fixtures: these tests exercise module state and events without a browser or network.
function fixture(maplibregl) {
  const doc = { defaultView: { AbortController, setTimeout, clearTimeout, maplibregl }, readyState: 'complete' };
  class Element extends EventTarget {
    ownerDocument = doc;
    parentElement = null;
    children = [];
    style = {};
    attrs = {};
    value = '';
    focus() { doc.activeElement = this; }
    constructor(tag) { super(); this.tagName = tag; }
    setAttribute(key, value) { this.attrs[key] = String(value); }
    getAttribute(key) { return this.attrs[key] ?? null; }
    removeAttribute(key) { delete this.attrs[key]; }
    append(...children) { for (const child of children) { child.remove(); child.parentElement = this; this.children.push(child); } }
    replaceChildren(...children) { for (const child of [...this.children]) child.remove(); this.append(...children); }
    insertBefore(child, sibling) { child.remove(); child.parentElement = this; this.children.splice(this.children.indexOf(sibling), 0, child); }
    remove() {
      if (!this.parentElement) return;
      this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1);
      this.parentElement = null;
    }
    closest(tag) { return this.tagName === tag ? this : this.parentElement?.closest(tag); }
    click() { this.dispatchEvent(new Event('click', { cancelable: true })); }
    reportValidity() { return this.value !== '' && Number(this.value) >= this.min && Number(this.value) <= this.max; }
    getBoundingClientRect() { return { left: 0, top: 0, width: 360, height: 245 }; }
    setPointerCapture() {}
  }
  doc.createElement = (tag) => new Element(tag);
  doc.createElementNS = (_, tag) => new Element(tag);
  return doc.createElement('div');
}

function byClass(root, name) {
  const matches = (root.className ?? root.getAttribute('class') ?? '').split(' ').includes(`clinic-map${name ? `__${name}` : ''}`);
  return [...(matches ? [root] : []), ...root.children.flatMap((child) => byClass(child, name))];
}

function emit(target, event, props) {
  target.dispatchEvent(Object.assign(new Event(event), props));
}

test('offline demo supports all six route choices and accessible navigation', () => {
  class NeverLoad { constructor() { assert.fail('Demo must not start MapLibre'); } }
  const container = fixture({ Map: NeverLoad, Marker: NeverLoad });
  const destroy = mountClinicMap(container, { demo: true, styleUrl: 'https://example.invalid/style.json' });
  assert.match(byClass(container, 'notice')[0].textContent, /Fictional demo/);
  const select = byClass(container, 'entrances')[0];
  assert.match(select.children[1].textContent, /step-free, demo/);
  const starts = byClass(container, 'start');
  const geometry = new Set();
  for (const option of select.children) {
    select.value = option.value;
    select.dispatchEvent(new Event('change'));
    for (const start of starts) {
      start.click();
      assert.equal(start.getAttribute('aria-pressed'), 'true');
      assert.equal(starts.filter((button) => button.getAttribute('aria-pressed') === 'true').length, 1);
      assert.equal(byClass(container, 'route-title')[0].textContent, `${start.textContent} to ${option.textContent}`);
      assert.ok(byClass(container, 'steps')[0].children.length >= 2);
      assert.equal(byClass(container, 'route').length, 3);
      const [active] = byClass(container, 'route--active');
      assert.equal(active.getAttribute('stroke-dasharray'), null);
      geometry.add(active.getAttribute('points'));
    }
  }
  assert.equal(geometry.size, 6);
  const zoom = byClass(container, 'control').find((button) => button.textContent === 'Zoom in');
  const graphic = byClass(container, 'graphic')[0];
  const [world] = graphic.children;
  zoom.click();
  assert.match(world.getAttribute('transform'), /scale\(1.3\)/);
  const beforeDrag = world.getAttribute('transform');
  emit(graphic, 'pointerdown', { pointerId: 1, button: 0, clientX: 180, clientY: 100 });
  emit(graphic, 'pointermove', { pointerId: 1, clientX: 220, clientY: 125 });
  assert.notEqual(world.getAttribute('transform'), beforeDrag);
  emit(graphic, 'pointerdown', { pointerId: 2, button: 0, clientX: 250, clientY: 125 });
  emit(graphic, 'pointermove', { pointerId: 2, clientX: 280, clientY: 125 });
  assert.match(world.getAttribute('transform'), /scale\(2.6\)/);
  byClass(container, 'control').find((button) => button.textContent === 'Reset view').click();
  assert.match(world.getAttribute('transform'), /scale\(1\)/);
  destroy();
  destroy();
  assert.equal(container.children.length, 0);
});

test('real clinic fallback does not invent routes and accepts validated coordinates inside an outer form', () => {
  const container = fixture();
  const outer = container.ownerDocument.createElement('form');
  outer.append(container);
  const picks = [];
  const destroy = mountClinicMap(container, { clinic: { name: '<img>', lat: null, lon: null }, onPick: (point) => picks.push(point) });
  assert.equal(byClass(container, 'title')[0].textContent, '<img>');
  assert.equal(byClass(container, 'route').length, 0);
  assert.equal(byClass(container, 'entrances').length, 0);
  assert.equal(byClass(container, 'pin')[0].getAttribute('visibility'), 'hidden');
  assert.deepEqual(picks, []);
  const [lat, lon] = byClass(container, 'coordinate-input');
  assert.equal(byClass(container, 'coordinate-form')[0].tagName, 'div');
  assert.equal(lat.getAttribute('form'), '');
  lat.value = '91';
  lon.value = '0';
  byClass(container, 'coordinate-submit')[0].click();
  assert.deepEqual(picks, []);
  lat.value = '0';
  const event = new Event('keydown', { cancelable: true });
  Object.defineProperties(event, { key: { value: 'Enter' }, target: { value: lat } });
  byClass(container, 'coordinate-fields')[0].dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(picks, [{ lat: 0, lon: 0 }]);
  assert.equal(byClass(container, 'pin')[0].getAttribute('visibility'), 'visible');
  assert.equal(byClass(container, 'navigation')[0].hidden, true);
  assert.match(byClass(container, 'status')[0].textContent, /Street map unavailable/);
  destroy();
});

function stubMaplibre() {
  const state = { markers: [] };
  class Map {
    handlers = {};
    sources = {};
    layers = [];
    constructor(options) { state.map = this; this.options = options; this.zoom = options.zoom; }
    on(name, handler) { this.handlers[name] = handler; }
    getCanvas() { return this.options.container; }
    setZoom(value) { this.zoom = value; }
    getZoom() { return this.zoom; }
    getSource(key) { return this.sources[key]; }
    addSource(key, source) { this.sources[key] = { ...source, setData(data) { this.data = data; } }; }
    addLayer(layer) { this.layers.push(layer); }
    fitBounds(bounds) { this.bounds = bounds; this.fitCount = (this.fitCount ?? 0) + 1; }
    resize() {}
    remove() { this.removed = true; }
  }
  class Marker {
    constructor(options) { state.markers.push(this); state.marker = this; this.options = options; }
    setLngLat([lng, lat]) { this.lngLat = { lng, lat }; return this; }
    getLngLat() { return this.lngLat; }
    getElement() { return this.options.element ?? state.map.options.container; }
    addTo() { return this; }
    on(name, handler) { this[name] = handler; }
    remove() { this.removed = true; }
  }
  return { state, Map, Marker };
}

test('real map uses the supplied style and reports map clicks and marker drags', () => {
  const lib = stubMaplibre();
  const container = fixture(lib);
  const picks = [];
  const styleUrl = 'https://example.invalid/style.json?key=opaque';
  const destroy = mountClinicMap(container, { clinic: { lat: 55, lon: 73 }, styleUrl, onPick: (point) => picks.push(point) });
  const { map } = lib.state;
  assert.equal(map.options.style, styleUrl);
  assert.deepEqual(map.options.center, [73, 55]);
  map.handlers.load();
  const { marker } = lib.state;
  assert.equal(marker.options.draggable, true);
  assert.deepEqual(picks, []);
  map.handlers.click({ lngLat: { lat: 10, lng: 181 } });
  marker.setLngLat([-178, 11]);
  marker.dragend();
  assert.deepEqual(picks, [{ lat: 10, lon: -179 }, { lat: 11, lon: -178 }]);
  assert.equal(byClass(container, 'navigation')[0].hidden, false);
  byClass(container, 'control')[0].click();
  assert.equal(map.zoom, 17);
  destroy();
  assert.equal(map.removed, true);
  assert.equal(marker.removed, true);
});

test('planner places the endpoints without moving the clinic and clears old route geometry', () => {
  const lib = stubMaplibre();
  const container = fixture(lib);
  const points = [];
  let planner, closed = false;
  const destroy = mountClinicMap(container, {
    clinic: { lat: 55, lon: 73 }, styleUrl: 'https://example.invalid/style.json',
    plannerFactory(_host, callbacks) {
      planner = callbacks;
      return { pick(point) { points.push(point); }, destroy() { closed = true; } };
    },
  });
  const { map } = lib.state;
  map.handlers.load();
  map.handlers.click({ lngLat: { lat: 55.001, lng: 73.001 } });
  assert.deepEqual(points, []);
  planner.onPickMode(true);
  map.handlers.click({ lngLat: { lat: 55.001, lng: 73.001 } });
  assert.deepEqual(points, [{ lat: 55.001, lon: 73.001 }]);
  planner.onPickMode(false);
  const start = points[0], entrance = { lat: 55.002, lon: 73.002 };
  const coordinates = [[73.001, 55.001], [73.002, 55.002]];
  planner.onUpdate({ start, entrance, route: { distance: 200, coordinates } });
  assert.deepEqual(lib.state.markers[0].getLngLat(), { lat: 55, lng: 73 });
  assert.equal(lib.state.markers[0].options.draggable, false);
  assert.equal(lib.state.markers.length, 3);
  assert.equal(map.layers.length, 2);
  assert.deepEqual(map.sources['visit-walking-route'].data.features[0].geometry.coordinates, coordinates);
  assert.ok(map.bounds);
  planner.onUpdate({ start: null, entrance, route: null });
  assert.deepEqual(map.sources['visit-walking-route'].data.features, []);
  assert.equal(lib.state.markers[1].removed, true);
  destroy();
  assert.ok(closed);
  assert.equal(lib.state.markers[2].removed, true);
});

function findControl(root, name) {
  if (root.tagName === 'button' && root.textContent === name) return root;
  for (const child of root.children) {
    const found = findControl(child, name);
    if (found) return found;
  }
}

test('meeting marker restores on map load, previews placements, and never affects walking bounds', async () => {
  const lib = stubMaplibre();
  const container = fixture(lib);
  const saved = { lat: 50, lon: 10, label: 'Meeting bench' };
  const writes = [];
  const walkCoordinates = [[73, 55], [73.002, 55.002]];
  let plannerHost;
  const destroy = mountClinicMap(container, {
    clinic: { name: 'Clinic', lat: 55, lon: 73 }, styleUrl: 'https://example.invalid/style.json',
    getSavedEntrance: () => ({ lat: 55.002, lon: 73.002, name: 'Main entrance' }),
    getMeetingPoint: () => saved,
    getMeetingTime: () => '08:10',
    onMeetingPointChange: point => writes.push(point),
    plannerFactory(host, callbacks) {
      plannerHost = host;
      return mountRoutePlanner(host, { ...callbacks, fetchImpl: async url => {
        assert.equal(url, '/api/walking-route?fromLat=55&fromLon=73&toLat=55.002&toLon=73.002');
        return { ok: true, json: async () => ({ distance: 200, coordinates: walkCoordinates }) };
      } });
    },
  });
  const findPlanner = (root, hook) => root.className?.split(' ').includes(`route-planner__${hook}`)
    ? root : root.children.map(child => findPlanner(child, hook)).find(Boolean);
  assert.equal(findPlanner(plannerHost, 'meeting-time').value, '08:10');
  const { map, markers } = lib.state;
  assert.equal(markers.length, 0);
  map.handlers.load();
  const marker = markers.find(point => point.options.element?.className === 'clinic-map__meeting-marker');
  assert.ok(marker);
  assert.equal(marker.getElement().getAttribute('aria-label'), 'Meeting point: Meeting bench');
  assert.deepEqual(marker.getLngLat(), { lat: 50, lng: 10 });
  assert.deepEqual(writes, []);
  const place = findControl(plannerHost, 'Place meeting point on map');
  place.click();
  const [stage] = byClass(container, 'stage');
  assert.equal(container.ownerDocument.activeElement, stage);
  assert.equal(stage.tabIndex, -1);
  assert.equal(map.getCanvas().style.cursor, 'crosshair');
  emit(stage, 'keydown', { key: 'Escape' });
  assert.equal(container.ownerDocument.activeElement, place);
  assert.equal(map.getCanvas().style.cursor, '');
  place.click();
  map.handlers.click({ lngLat: { lat: 45, lng: 181 } });
  assert.deepEqual(marker.getLngLat(), { lat: 45, lng: -179 });
  assert.deepEqual(writes, []);
  findControl(plannerHost, 'Save meeting point').click();
  assert.deepEqual(writes, [{ lat: 45, lon: -179, label: 'Meeting bench' }]);
  findControl(plannerHost, 'Place start on map').click();
  map.handlers.click({ lngLat: { lat: 55, lng: 73 } });
  findControl(plannerHost, 'Walk route').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(map.fitCount, 1);
  assert.deepEqual(map.bounds, walkCoordinates);
  findControl(plannerHost, 'Remove meeting point').click();
  assert.equal(marker.removed, true);
  assert.equal(map.fitCount, 1);
  assert.deepEqual(map.sources['visit-walking-route'].data.features[0].geometry.coordinates, walkCoordinates);
  assert.equal(writes.at(-1), null);
  findControl(plannerHost, 'Place meeting point on map').click();
  map.handlers.click({ lngLat: { lat: 45, lng: 179 } });
  const draftMarker = markers.at(-1);
  assert.equal(draftMarker.getElement().getAttribute('aria-label'), 'Meeting point draft');
  destroy();
  assert.equal(draftMarker.removed, true);
});

test('without a street map, meeting points still save via manual coordinates', () => {
  const container = fixture();
  const writes = [];
  const destroy = mountClinicMap(container, {
    clinic: { lat: 55, lon: 73 }, plannerFactory: mountRoutePlanner,
    onMeetingPointChange: point => writes.push(point),
  });
  const place = findControl(container, 'Place meeting point on map');
  place.click();
  assert.equal(place.getAttribute('aria-pressed'), 'false');
  const fields = place.parentElement.parentElement;
  const coordinateInputs = fields.children.find(field => field.className === 'route-planner__coordinates').children;
  coordinateInputs[0].children[1].value = '55';
  coordinateInputs[1].children[1].value = '73';
  fields.children.find(field => field.children[1]?.className === 'route-planner__meeting-label').children[1].value = 'Bus shelter';
  findControl(fields, 'Save meeting point').click();
  assert.deepEqual(writes, [{ lat: 55, lon: 73, label: 'Bus shelter' }]);
  destroy();
});

test('planner does not mount in demo or clinic pin picker', () => {
  const plannerFactory = () => assert.fail('Route planner mounted outside the real map tab');
  const demo = mountClinicMap(fixture(), { demo: true, plannerFactory });
  const editor = mountClinicMap(fixture(), { onPick() {}, plannerFactory });
  demo();
  editor();
});

test('style failure leaves the coordinate-only pin and removes the live map', () => {
  const lib = stubMaplibre();
  const container = fixture(lib);
  const destroy = mountClinicMap(container, { clinic: { lat: 55, lon: 73 }, styleUrl: 'https://example.invalid/style.json' });
  lib.state.map.handlers.error({ error: new Error('style unavailable') });
  assert.equal(lib.state.map.removed, true);
  assert.equal(byClass(container, 'live').length, 0);
  assert.equal(byClass(container, 'pin')[0].getAttribute('visibility'), 'visible');
  assert.equal(byClass(container, 'coordinate-form').length, 0);
  destroy();
});
