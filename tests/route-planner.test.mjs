import test from 'node:test';
import assert from 'node:assert/strict';
import { mountRoutePlanner } from '../public/route-planner.mjs';

// Exercise the mounted DOM and its events without a browser or any network access.
function fixture() {
  const doc = { createElement: tag => new Element(tag), defaultView: { navigator: {} } };
  class Element extends EventTarget {
    ownerDocument = doc;
    children = [];
    parent = null;
    attributes = new Map();
    className = '';
    textContent = '';
    value = '';
    select() { this.selectedText = this.value; }
    hidden = false;
    disabled = false;
    constructor(tag) { super(); this.tag = tag; }
    setAttribute(key, value) { this.attributes.set(key, String(value)); }
    append(...nodes) {
      for (const node of nodes) {
        node.remove();
        node.parent = this;
        this.children.push(node);
      }
    }
    replaceChildren(...nodes) {
      for (const node of [...this.children]) node.remove();
      this.append(...nodes);
    }
    remove() {
      if (!this.parent) return;
      this.parent.children.splice(this.parent.children.indexOf(this), 1);
      this.parent = null;
    }
    click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
    focus() { doc.activeElement = this; }
  }
  return doc.createElement('div');
}

function findAll(node, match) {
  return [...(match(node) ? [node] : []), ...node.children.flatMap(child => findAll(child, match))];
}
function hooks(root, suffix) {
  return findAll(root, node => node.className.split(' ').includes(`route-planner__${suffix}`));
}
function control(root, name) {
  const matches = findAll(root, node => node.tag === 'button' && node.textContent === name);
  assert.equal(matches.length, 1, name);
  return matches[0];
}
function choose(select, value) {
  select.value = value;
  select.dispatchEvent(new Event('change'));
}
function coordinates(root, key, lat, lon) {
  const [latInput, lonInput] = hooks(hooks(root, key)[0], 'coordinate');
  latInput.value = String(lat);
  lonInput.value = String(lon);
  control(root, `Use ${key} coordinates`).click();
}
function deferred() {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
}
const response = body => ({ ok: true, json: async () => body });
const settle = () => new Promise(resolve => setImmediate(resolve));
const clinic = { lat: 60.01, lon: -12.02, name: 'Clinic' };
const stop = { lat: 60, lon: -12.03, name: 'Library stop' };
const parking = { lat: 60.05, lon: -12, name: 'Car park' };
const entrance = { lat: 60.015, lon: -12.025, name: '<Main door>' };
const route = { distance: 432, coordinates: [[stop.lon, stop.lat], [entrance.lon, entrance.lat]] };

function mount(fetchImpl, selectedClinic = clinic, savedEntranceOptions = {}) {
  const container = fixture();
  const updates = [];
  const pickModes = [];
  const planner = mountRoutePlanner(container, {
    clinic: selectedClinic, fetchImpl, onUpdate: update => updates.push(update), onPickMode: mode => pickModes.push(mode),
    ...savedEntranceOptions,
  });
  return { container, planner, updates, pickModes };
}

test('nearby searches disclose coordinates, run only on click, and use unconfirmed entrance labels', async () => {
  const calls = [];
  const { container, planner, updates } = mount(async url => {
    calls.push(url);
    if (url.startsWith('/api/nearby?')) {
      return response({ stops: [stop, { ...stop, lat: 91 }], parking: [parking], entrances: [entrance] });
    }
    return response(route);
  });
  assert.deepEqual(calls, []);
  assert.match(hooks(container, 'privacy')[0].textContent, /latitude 60\.01, longitude -12\.02/);
  assert.match(hooks(container, 'notice')[0].textContent, /do not verify accessibility or winter conditions/);
  const attributionLinks = findAll(hooks(container, 'attribution')[0], node => node.tag === 'a');
  assert.deepEqual(attributionLinks.map(link => [link.textContent, link.href]), [
    ['© OpenStreetMap contributors', 'https://www.openstreetmap.org/copyright'],
    ['Fix the map', 'https://www.openstreetmap.org/fixthemap'],
    ['Routing operator and contact', 'https://routing.openstreetmap.de/about.html'],
  ]);
  assert.equal(control(container, 'Walk route').disabled, true);
  control(container, 'Search nearby').click();
  await settle();
  assert.deepEqual(calls, ['/api/nearby?lat=60.01&lon=-12.02']);
  const [startSelect, entranceSelect] = hooks(container, 'nearby-select');
  assert.deepEqual(startSelect.children.slice(1).map(o => o.textContent), ['Library stop']);
  assert.equal(entranceSelect.children[1].textContent, '<Main door> (unconfirmed)');
  choose(startSelect, '0');
  choose(entranceSelect, '0');
  assert.deepEqual(updates.at(-1), { start: stop, entrance, route: null });
  assert.equal(calls.length, 1);
  control(container, 'Walk route').click();
  await settle();
  assert.equal(calls[1], '/api/walking-route?fromLat=60&fromLon=-12.03&toLat=60.015&toLon=-12.025');
  assert.deepEqual(updates.at(-1), { start: stop, entrance, route });
  assert.match(hooks(container, 'result')[0].textContent, /432 m/);
  assert.equal(hooks(container, 'result')[0].parent.attributes.get('role'), 'status');
  const [mode] = hooks(container, 'mode');
  choose(mode, 'parking');
  assert.deepEqual(updates.at(-1), { start: null, entrance, route: null });
  assert.equal(hooks(container, 'result')[0].hidden, true);
  choose(startSelect, '0');
  assert.deepEqual(updates.at(-1), { start: parking, entrance, route: null });
  choose(mode, 'drop-off');
  assert.equal(startSelect.parent.hidden, true);
  assert.equal(startSelect.disabled, true);
  assert.equal(calls.length, 2);
  planner.destroy();
});

test('only explicit placement and valid coordinates commit manual points', () => {
  const { container, planner, updates, pickModes } = mount(() => assert.fail('No fetch expected'), null);
  assert.equal(control(container, 'Search nearby').disabled, true);
  const point = { lat: 0, lon: 0 };
  planner.pick(point);
  assert.deepEqual(updates, []);
  const placeStart = control(container, 'Place start on map');
  const cancel = control(container, 'Cancel start placement');
  assert.equal(cancel.hidden, true);
  placeStart.click();
  assert.equal(placeStart.attributes.get('aria-pressed'), 'true');
  assert.equal(cancel.hidden, false);
  planner.pick({ lat: 91, lon: 0 });
  assert.deepEqual(updates, []);
  cancel.click();
  assert.equal(container.ownerDocument.activeElement, placeStart);
  planner.pick(point);
  assert.deepEqual(updates, []);
  coordinates(container, 'start', '', 0);
  coordinates(container, 'start', 0, -181);
  assert.deepEqual(updates, []);
  choose(hooks(container, 'mode')[0], 'drop-off');
  coordinates(container, 'start', 0, 0);
  const start = { ...point, name: 'Drop-off pin' };
  assert.deepEqual(updates.at(-1), { start, entrance: null, route: null });
  control(container, 'Place entrance on map').click();
  planner.pick({ lat: -3, lon: 5 });
  assert.deepEqual(updates.at(-1), { start, entrance: { lat: -3, lon: 5, name: 'Entrance pin' }, route: null });
  assert.deepEqual(pickModes, [true, false, true, false]);
  planner.destroy();
});

test('saved entrances restore without fetches or writes and never classify matching mapped or manual points as saved', async () => {
  const calls = [];
  const writes = [];
  let reads = 0;
  const { container, planner, updates } = mount(async url => {
    calls.push(url);
    return response({ stops: [], parking: [], entrances: [{ ...entrance, addedByYou: true }] });
  }, clinic, {
    getSavedEntrance: () => { reads++; return { ...entrance, extra: 'not part of the door' }; },
    onSavedEntranceChange: door => writes.push(door),
  });
  const selected = { start: null, entrance: { ...entrance, addedByYou: true }, route: null };
  const entranceField = hooks(container, 'entrance')[0];
  const [mapped] = hooks(entranceField, 'nearby-select');
  const [selectionStatus] = hooks(entranceField, 'status');
  const useSaved = control(container, 'Use saved entrance');
  assert.deepEqual(updates, [selected]);
  assert.equal(reads, 1);
  assert.deepEqual(calls, []);
  assert.deepEqual(writes, []);
  assert.equal(useSaved.hidden, true);
  assert.equal(selectionStatus.textContent, 'Entrance: <Main door> (Added by you).');
  control(container, 'Search nearby').click();
  await settle();
  assert.equal(mapped.value, '');
  choose(mapped, '0');
  assert.deepEqual(updates.at(-1), { ...selected, entrance });
  assert.equal(selectionStatus.textContent, 'Entrance: <Main door> (unconfirmed).');
  assert.equal(mapped.value, '0');
  assert.equal(useSaved.hidden, false);
  useSaved.click();
  assert.deepEqual(updates.at(-1), selected);
  assert.equal(mapped.value, '');
  coordinates(container, 'entrance', entrance.lat, entrance.lon);
  assert.deepEqual(updates.at(-1).entrance, { lat: entrance.lat, lon: entrance.lon, name: 'Entrance pin' });
  assert.equal(mapped.value, '');
  assert.equal(useSaved.hidden, false);
  assert.equal(calls.length, 1);
  assert.deepEqual(writes, []);
  planner.destroy();
});

test('a mapped entrance only becomes saved after an explicit Save; rename keeps the route and remove clears it', async () => {
  const calls = [];
  const writes = [];
  const { container, planner, updates } = mount(async url => {
    calls.push(url);
    return response(url.startsWith('/api/nearby?') ? { stops: [stop], parking: [], entrances: [entrance] } : route);
  }, clinic, { onSavedEntranceChange: door => writes.push(door) });
  const save = control(container, 'Save my entrance');
  const rename = control(container, 'Rename saved entrance');
  const remove = control(container, 'Remove saved entrance');
  const walk = control(container, 'Walk route');
  const [name] = hooks(container, 'entrance-name');
  assert.equal(name.maxLength, 100);
  assert.equal(save.disabled, true);
  assert.match(hooks(container, 'notice')[0].textContent, /Save only if you know this is your entrance/);
  control(container, 'Search nearby').click();
  await settle();
  const [startSelect, entranceSelect] = hooks(container, 'nearby-select');
  choose(startSelect, '0');
  choose(entranceSelect, '0');
  assert.equal(name.value, entrance.name);
  assert.deepEqual(writes, []);
  assert.equal(save.disabled, false);
  walk.click();
  await settle();
  const withRoute = updates.at(-1);
  assert.deepEqual(withRoute.route, route);
  for (const invalid of ['  ', 'x'.repeat(101), 'a\u007fb', 'a\uD800b']) {
    name.value = invalid;
    save.click();
    assert.deepEqual(writes, []);
    assert.equal(updates.at(-1), withRoute);
    assert.ok(hooks(container, 'status').some(node => /1 to 100 characters/.test(node.textContent)));
  }
  name.value = '  Side door  ';
  save.click();
  const saved = { lat: entrance.lat, lon: entrance.lon, name: 'Side door' };
  assert.deepEqual(writes, [saved]);
  assert.deepEqual(updates.at(-1), { start: stop, entrance: { ...saved, addedByYou: true }, route });
  assert.equal(save.hidden, true);
  assert.equal(rename.hidden, false);
  assert.equal(remove.hidden, false);
  name.value = ' North door ';
  rename.click();
  const renamed = { ...saved, name: 'North door' };
  assert.deepEqual(writes, [saved, renamed]);
  assert.deepEqual(updates.at(-1), { start: stop, entrance: { ...renamed, addedByYou: true }, route });
  assert.equal(name.value, 'North door');
  assert.equal(hooks(container, 'result')[0].hidden, false);
  rename.click();
  assert.deepEqual(writes, [saved, renamed]);
  remove.click();
  assert.deepEqual(writes, [saved, renamed, null]);
  assert.deepEqual(updates.at(-1), { start: stop, entrance: null, route: null });
  assert.equal(hooks(container, 'result')[0].hidden, true);
  assert.equal(remove.hidden, true);
  assert.equal(walk.disabled, true);
  assert.equal(calls.length, 2);
  planner.destroy();
});

test('using a saved entrance at a different point aborts an in-flight route, and removing an inactive saved entrance leaves the selection alone', async () => {
  const pending = deferred();
  const calls = [];
  const writes = [];
  const { container, planner, updates } = mount((url, { signal }) => {
    calls.push({ url, signal });
    return pending.promise;
  }, clinic, { getSavedEntrance: () => entrance, onSavedEntranceChange: door => writes.push(door) });
  const useSaved = control(container, 'Use saved entrance');
  coordinates(container, 'start', stop.lat, stop.lon);
  control(container, 'Place entrance on map').click();
  planner.pick({ lat: 60.016, lon: -12.026 });
  const walk = control(container, 'Walk route');
  walk.click();
  assert.equal(calls[0].signal.aborted, false);
  useSaved.click();
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(walk.disabled, false);
  assert.deepEqual(updates.at(-1).entrance, { ...entrance, addedByYou: true });
  assert.equal(updates.at(-1).route, null);
  assert.deepEqual(writes, []);
  pending.resolve(response(route));
  const count = updates.length;
  await settle();
  assert.equal(updates.length, count);
  coordinates(container, 'entrance', entrance.lat, entrance.lon);
  const manualSelection = updates.at(-1);
  control(container, 'Remove saved entrance').click();
  assert.deepEqual(writes, [null]);
  assert.equal(updates.at(-1), manualSelection);
  assert.equal(walk.disabled, false);
  assert.equal(useSaved.hidden, true);
  control(container, 'Save my entrance').click();
  const saved = { lat: entrance.lat, lon: entrance.lon, name: 'Entrance pin' };
  assert.deepEqual(writes, [null, saved]);
  assert.deepEqual(updates.at(-1).entrance, { ...saved, addedByYou: true });
  assert.equal(calls.length, 1);
  planner.destroy();
});

test('invalid saved entrances are ignored and the load callback is optional and read-only', () => {
  const noFetch = () => assert.fail('No fetch expected');
  for (const invalid of [null, { ...entrance, lat: 91 }, { ...entrance, name: ' ' }, { ...entrance, name: '\u0000door' }]) {
    const { container, planner, updates } = mount(noFetch, clinic, {
      getSavedEntrance: () => invalid,
      onSavedEntranceChange: () => assert.fail('No saved entrance write expected'),
    });
    assert.deepEqual(updates, []);
    assert.equal(control(container, 'Remove saved entrance').hidden, true);
    planner.destroy();
  }
  const { container, planner, updates } = mount(noFetch, clinic, { getSavedEntrance: () => entrance });
  assert.deepEqual(updates.at(-1).entrance, { ...entrance, addedByYou: true });
  assert.equal(control(container, 'Rename saved entrance').hidden, true);
  assert.equal(control(container, 'Remove saved entrance').hidden, true);
  planner.destroy();
});

function setMeetingCoordinates(root, lat, lon) {
  const [latInput, lonInput] = hooks(hooks(root, 'meeting')[0], 'coordinate');
  latInput.value = String(lat);
  lonInput.value = String(lon);
  return [latInput, lonInput];
}

test('meeting drafts use the map, manual coordinates and saved entrance without changing an active walk', async () => {
  const calls = [], writes = [], markers = [];
  const pending = deferred();
  const { container, planner, updates, pickModes } = mount((url, { signal }) => {
    calls.push({ url, signal });
    return pending.promise;
  }, clinic, {
    getSavedEntrance: () => entrance,
    onMeetingPointChange: point => writes.push(point),
    onMeetingPointUpdate: point => markers.push(point),
  });
  const [label] = hooks(container, 'meeting-label');
  const save = control(container, 'Save meeting point');
  const remove = control(container, 'Remove meeting point');
  const place = control(container, 'Place meeting point on map');
  coordinates(container, 'start', stop.lat, stop.lon);
  control(container, 'Walk route').click();
  const before = updates.at(-1);
  assert.deepEqual(markers, [null]);
  planner.pick({ lat: 10, lon: 20 });
  assert.deepEqual(markers, [null]);
  place.click();
  assert.equal(place.attributes.get('aria-pressed'), 'true');
  planner.pick({ lat: 91, lon: 20 });
  assert.deepEqual(markers, [null]);
  planner.pick({ lat: 10, lon: 20 });
  assert.deepEqual(pickModes, [true, false]);
  assert.deepEqual(markers.at(-1), { lat: 10, lon: 20, label: '' });
  assert.equal(container.ownerDocument.activeElement, label);
  assert.deepEqual(writes, []);
  assert.equal(updates.at(-1), before);
  assert.equal(calls[0].signal.aborted, false);

  setMeetingCoordinates(container, '', 181);
  save.click();
  assert.deepEqual(writes, []);
  setMeetingCoordinates(container, 0, -180);
  control(container, 'Use meeting point coordinates').click();
  assert.deepEqual(markers.at(-1), { lat: 0, lon: -180, label: '' });
  assert.deepEqual(writes, []);
  for (const bad of ['', 'x'.repeat(151), 'a\u2028b', '\u0000bad']) {
    label.value = bad;
    save.click();
    assert.deepEqual(writes, []);
  }
  label.value = '  Lobby bench  ';
  save.click();
  const manual = { lat: 0, lon: -180, label: 'Lobby bench' };
  assert.deepEqual(writes, [manual]);
  assert.deepEqual(markers.at(-1), manual);
  control(container, 'Use saved entrance for meeting point').click();
  const door = { lat: entrance.lat, lon: entrance.lon, label: 'Lobby bench' };
  assert.deepEqual(markers.at(-1), door);
  assert.deepEqual(writes, [manual]);
  save.click();
  assert.deepEqual(writes, [manual, door]);
  assert.equal(updates.at(-1), before);
  assert.equal(calls[0].signal.aborted, false);
  pending.resolve(response(route));
  await settle();
  const active = updates.at(-1);
  assert.deepEqual(active.route, route);
  remove.click();
  assert.deepEqual(writes, [manual, door, null]);
  assert.equal(markers.at(-1), null);
  assert.equal(updates.at(-1), active);
  assert.deepEqual(calls.map(call => call.url), ['/api/walking-route?fromLat=60&fromLon=-12.03&toLat=60.015&toLon=-12.025']);
  planner.destroy();
});

test('copy is explicit, includes only the saved label and edited time, and falls back to selectable text', async () => {
  const writes = [], clipboard = [];
  const saved = { lat: 10, lon: 20, label: '<Lobby bench>', clinicKey: 'ignored' };
  const { container, planner } = mount(() => assert.fail('No fetch expected'), { ...clinic, name: 'Private clinic' }, {
    getMeetingPoint: () => saved,
    onMeetingPointChange: point => writes.push(point),
    getMeetingTime: () => '14:20',
  });
  const { ownerDocument: doc } = container;
  doc.defaultView.navigator.clipboard = { writeText: async text => { clipboard.push(text); } };
  const [time] = hooks(container, 'meeting-time');
  const [fallback] = hooks(container, 'meeting-message');
  const copy = control(container, 'Copy meeting message');
  assert.equal(time.value, '14:20');
  assert.deepEqual(writes, []);
  assert.deepEqual(clipboard, []);
  assert.equal(fallback.parent.hidden, true);
  time.value = '15:45';
  hooks(container, 'meeting-label')[0].value = 'Unsaved label';
  copy.click();
  await settle();
  assert.deepEqual(clipboard, ['Let’s meet at <Lobby bench> at 15:45.']);
  assert.equal(fallback.parent.hidden, true);
  doc.defaultView.navigator.clipboard.writeText = async () => { throw new Error('Denied'); };
  time.value = '';
  copy.click();
  await settle();
  assert.equal(fallback.parent.hidden, false);
  assert.equal(fallback.readOnly, true);
  assert.equal(fallback.selectedText, 'Let’s meet at <Lobby bench>.');
  assert.equal(doc.activeElement, fallback);
  time.value = '24:00';
  copy.click();
  assert.equal(fallback.parent.hidden, true);
  assert.equal(doc.activeElement, time);
  assert.deepEqual(writes, []);
  planner.destroy();
});

test('meeting write errors preserve the saved point and allow a retry', async () => {
  const saved = { lat: 10, lon: 20, label: 'Outside' };
  const markers = [];
  let result = false;
  const { container, planner } = mount(() => assert.fail('No fetch expected'), clinic, {
    getMeetingPoint: () => saved,
    getMeetingTime: () => '99:99',
    onMeetingPointChange: point => {
      if (!point && !result) return Promise.reject(new Error('Storage is unavailable'));
      return result;
    },
    onMeetingPointUpdate: point => markers.push(point),
  });
  const [label] = hooks(container, 'meeting-label');
  const remove = control(container, 'Remove meeting point');
  const save = control(container, 'Save meeting point');
  assert.equal(hooks(container, 'meeting-time')[0].value, '');
  label.value = 'New label';
  save.click();
  assert.deepEqual(markers, [saved]);
  assert.equal(label.value, 'New label');
  assert.ok(hooks(container, 'status').some(node => /Could not save/.test(node.textContent)));
  remove.click();
  await settle();
  assert.deepEqual(markers, [saved]);
  assert.equal(remove.hidden, false);
  assert.ok(hooks(container, 'status').some(node => /Could not remove/.test(node.textContent)));
  result = true;
  remove.focus();
  remove.click();
  await settle();
  assert.equal(remove.hidden, true);
  assert.equal(container.ownerDocument.activeElement, label);
  assert.deepEqual(markers, [saved, null]);
  planner.destroy();
});

test('changed endpoints abort in-flight routes and stale JSON cannot replace a newer result', async () => {
  const routeBody = deferred();
  const calls = [];
  const newRoute = { distance: 1250, coordinates: [[2, 1.5], [4, 3]] };
  let reading = false;
  const { container, planner, updates } = mount(async (url, { signal }) => {
    calls.push({ url, signal });
    return calls.length === 1 ? { ok: true, json: () => { reading = true; return routeBody.promise; } } : response(newRoute);
  });
  coordinates(container, 'start', 1, 2);
  coordinates(container, 'entrance', 3, 4);
  const walk = control(container, 'Walk route');
  walk.click();
  await settle();
  assert.equal(reading, true);
  assert.equal(walk.disabled, true);
  coordinates(container, 'start', 1.5, 2);
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(walk.disabled, false);
  walk.click();
  await settle();
  assert.match(calls[1].url, /fromLat=1\.5/);
  assert.deepEqual(updates.at(-1).route, newRoute);
  assert.match(hooks(container, 'result')[0].textContent, /1\.3 km/);
  const count = updates.length;
  routeBody.resolve(route);
  await settle();
  assert.equal(updates.length, count);
  assert.deepEqual(updates.at(-1).route, newRoute);
  planner.destroy();
});

test('destroy cancels map placement and both requests, ignoring later responses and events', async () => {
  const calls = [];
  const { container, planner, updates, pickModes } = mount((url, { signal }) => {
    const pending = deferred();
    calls.push({ url, signal, pending });
    return pending.promise;
  });
  const search = control(container, 'Search nearby');
  const place = control(container, 'Place entrance on map');
  const retained = container.ownerDocument.createElement('p');
  container.append(retained);
  search.click();
  coordinates(container, 'start', 1, 2);
  coordinates(container, 'entrance', 3, 4);
  control(container, 'Walk route').click();
  place.click();
  assert.equal(calls.length, 2);
  const count = updates.length;
  planner.destroy();
  planner.destroy();
  assert.deepEqual(container.children, [retained]);
  assert.deepEqual(pickModes, [true, false]);
  assert.ok(calls.every(({ signal }) => signal.aborted));
  calls[0].pending.resolve(response({ stops: [stop], parking: [], entrances: [entrance] }));
  calls[1].pending.resolve(response(route));
  place.click();
  planner.pick(clinic);
  await settle();
  assert.equal(updates.length, count);
  assert.deepEqual(pickModes, [true, false]);
});
