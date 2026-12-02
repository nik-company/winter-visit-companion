const SVG_NS = 'http://www.w3.org/2000/svg';
const WIDTH = 720;
const HEIGHT = 490;
const MERCATOR_LIMIT = 85.05112878;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

// The demo uses diagram coordinates, not positions on a real street map.
const ENTRANCES = [
  { id: 'main', name: 'Main entrance', point: [389, 294], label: [389, 276] },
  { id: 'east', name: 'East entrance (step-free, demo)', mapLabel: 'Step-free entrance', point: [557, 228], label: [543, 253] },
];
const STARTS = [
  {
    id: 'stop', name: 'Bus stop', point: [105, 422], label: [105, 456],
    approach: [[262, 422], [262, 318]],
    steps: ['From the bus stop, follow the south sidewalk east to the first marked crossing.',
      'Cross the street to the clinic plaza.'],
    main: { via: [[389, 318]], step: 'Follow the plaza path east, then turn left toward the main entrance.' },
    east: { via: [[603, 318], [603, 228]], step: 'Follow the plaza path east past the main entrance. Turn left at the corner, then left again toward the east entrance.' },
  },
  {
    id: 'parking', name: 'Parking lot', point: [430, 443], label: [430, 475],
    approach: [[430, 318]],
    steps: ['From the parking lot, follow the marked walking lane north.',
      'Use the crossing straight ahead to reach the clinic plaza.'],
    main: { via: [[389, 318]], step: 'Turn left onto the plaza path, then right toward the main entrance.' },
    east: { via: [[603, 318], [603, 228]], step: 'Turn right onto the plaza path. At the corner turn left, then turn left again toward the east entrance.' },
  },
  {
    id: 'dropoff', name: 'Drop-off', point: [621, 180], label: [657, 211],
    approach: [[603, 180]],
    steps: ['From the drop-off bay, step west onto the path along the east side of the clinic.'],
    main: { via: [[603, 318], [389, 318]], step: 'Turn left to follow the path south. At the corner, turn right onto the plaza path, then right again toward the main entrance.' },
    east: { via: [[603, 228]], step: 'Turn left and follow the path south, then turn right toward the east entrance.' },
  },
];

const rangeNumber = (value, max) => {
  if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) && Math.abs(number) <= max ? number : null;
};
const coordinates = (lat, lon) => {
  const point = { lat: rangeNumber(lat, 90), lon: rangeNumber(lon, 180) };
  return point.lat === null || point.lon === null ? null : point;
};
const wrapLongitude = (lon) => Math.abs(lon) <= 180 ? lon : ((lon + 180) % 360 + 360) % 360 - 180;

function ui(doc) {
  function node(tag, className, text) {
    const el = doc.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function svg(tag, attrs, text) {
    const el = doc.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
    if (text !== undefined) el.textContent = text;
    return el;
  }
  return { node, svg };
}

function mapGraphic(svg, label) {
  return svg('svg', {
    class: 'clinic-map__graphic', viewBox: `0 0 ${WIDTH} ${HEIGHT}`, width: '100%',
    role: 'img', 'aria-label': label,
  });
}

function drawDemo(svg, world) {
  const rect = (x, y, width, height, fill, rx = 0) => svg('rect', { x, y, width, height, fill, rx });
  const path = (d, stroke, width, dash) => svg('path', {
    d, fill: 'none', stroke, 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    ...(dash ? { 'stroke-dasharray': dash } : {}),
  });
  const label = (x, y, text, extra = {}) => svg('text', {
    x, y, fill: '#12384a', 'font-family': 'system-ui, sans-serif', 'font-size': 20,
    'font-weight': 700, 'text-anchor': 'middle', ...extra,
  }, text);
  world.append(rect(-100, -100, 920, 690, '#e9f3f6'));
  world.append(rect(33, 158, 124, 177, '#cbe2dd', 22), rect(306, 151, 277, 180, '#d4e7eb', 20));
  for (const [cx, cy] of [[64, 191], [117, 216], [78, 247], [115, 279], [61, 294], [273, 175], [273, 236], [680, 303], [577, 455]]) {
    world.append(svg('circle', { cx, cy, r: 12, fill: '#93bbad' }), svg('circle', { cx: cx - 4, cy: cy - 4, r: 5, fill: '#bee0d3' }));
  }
  for (const d of ['M -100 374 H 820', 'M 208 -100 V 374', 'M -100 110 H 820']) {
    world.append(path(d, '#bdcdd4', 60), path(d, '#fdfefe', 55), path(d, '#a7b9c4', 2, '10 14'));
  }
  world.append(rect(305, 411, 219, 72, '#d2dde7', 12), rect(620, 146, 73, 121, '#d2dde7', 12));
  for (const x of [322, 348, 374, 400, 463, 489, 513]) world.append(path(`M ${x} 422 V 451`, '#f8fbff', 3));
  world.append(path('M 39 422 H 275 M 262 422 V 318 H 603 V 172 M 430 443 V 318 M 389 318 V 294 M 603 228 H 557 M 603 180 H 648', '#f9fcff', 14));
  for (const x of [262, 430]) {
    for (let y = 349; y <= 399; y += 10) world.append(path(`M ${x - 10} ${y} H ${x + 10}`, '#839eac', 3));
  }
  world.append(rect(334, 164, 226, 133, '#adc5cf', 15), rect(330, 160, 227, 134, '#f8fcff', 14));
  world.append(rect(348, 177, 37, 37, '#176277', 9), path('M 357 195.5 H 376 M 366.5 186 V 205', '#fff', 4));
  world.append(label(401, 203, 'Demo clinic', { 'text-anchor': 'start', 'font-size': 24 }),
    label(100, 42, 'FICTIONAL SITE PLAN', { 'font-size': 15, 'letter-spacing': 1.2 }),
    path('M 672 73 V 42 L 666 50 M 672 42 L 678 50', '#12384a', 3), label(672, 32, 'N', { 'font-size': 17 }));

  const routes = svg('g', { class: 'clinic-map__routes', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  const points = svg('g', { class: 'clinic-map__landmarks' });
  world.append(routes, points);
  return (start, entrance) => {
    const line = (origin) => [origin.point, ...origin.approach, ...origin[entrance.id].via, entrance.point].join(' ');
    routes.replaceChildren(...STARTS.filter((origin) => origin !== start).map((origin) =>
      svg('polyline', { class: 'clinic-map__route', points: line(origin), stroke: '#55788d', 'stroke-width': 3, 'stroke-dasharray': '5 9' })),
    svg('polyline', { class: 'clinic-map__route-halo', points: line(start), stroke: '#fff', 'stroke-width': 11 }),
    svg('polyline', { class: 'clinic-map__route clinic-map__route--active', points: line(start), stroke: '#087467', 'stroke-width': 7 }));
    points.replaceChildren();
    for (const item of [...STARTS, ...ENTRANCES]) {
      const [cx, cy] = item.point;
      const selected = item === start || item === entrance;
      const ink = selected ? '#087467' : '#315c71';
      const group = svg('g', { class: `clinic-map__landmark${selected ? ' clinic-map__landmark--active' : ''}` });
      group.append(svg('circle', { cx, cy, r: selected ? 10 : 7, fill: selected ? ink : '#fff', stroke: selected ? '#fff' : ink, 'stroke-width': 3 }),
        label(...item.label, item.mapLabel ?? item.name, {
          fill: '#12384a', 'font-size': item.id === 'main' || item.id === 'east' ? 17 : 20,
          'text-anchor': item.id === 'east' ? 'end' : 'middle', stroke: '#fff',
          'stroke-width': 4, 'stroke-linejoin': 'round', 'paint-order': 'stroke',
        }));
      points.append(group);
    }
  };
}

function controls(node, listen, { zoom, pan, reset }) {
  const group = node('div', 'clinic-map__navigation');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Map navigation');
  for (const [text, label, action] of [
    ['Zoom in', 'Zoom in', () => zoom(1)], ['Zoom out', 'Zoom out', () => zoom(-1)],
    ['North', 'Pan map north', () => pan(0, -1)], ['West', 'Pan map west', () => pan(-1, 0)],
    ['East', 'Pan map east', () => pan(1, 0)], ['South', 'Pan map south', () => pan(0, 1)],
    ['Reset view', 'Reset view of map', reset],
  ]) {
    const button = node('button', 'clinic-map__control', text);
    button.type = 'button';
    button.setAttribute('aria-label', label);
    listen(button, 'click', action);
    group.append(button);
  }
  return group;
}

function demoCamera(graphic, world, listen) {
  let x = WIDTH / 2;
  let y = HEIGHT / 2;
  let zoom = 1;
  const pointers = new Map();
  function update(nx, ny, nz) {
    zoom = clamp(nz, 1, 3.5);
    x = clamp(nx, WIDTH / (2 * zoom) - 75, WIDTH + 75 - WIDTH / (2 * zoom));
    y = clamp(ny, HEIGHT / (2 * zoom) - 75, HEIGHT + 75 - HEIGHT / (2 * zoom));
    world.setAttribute('transform', `translate(${WIDTH / 2} ${HEIGHT / 2}) scale(${zoom}) translate(${-x} ${-y})`);
  }
  function viewPoint(event) {
    const box = graphic.getBoundingClientRect();
    const scale = Math.min(box.width / WIDTH, box.height / HEIGHT) || 1;
    return [(event.clientX - box.left - box.width / 2) / scale,
      (event.clientY - box.top - box.height / 2) / scale];
  }
  function anchor(before, after, nextZoom) {
    const next = clamp(nextZoom, 1, 3.5);
    update(x + before[0] / zoom - after[0] / next, y + before[1] / zoom - after[1] / next, next);
  }
  const midpoint = ([a, b]) => b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : a;
  const distance = ([a, b]) => b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 0;
  graphic.style.touchAction = 'none'; // Required for two-pointer gestures on the SVG.
  listen(graphic, 'pointerdown', (event) => {
    if (event.button !== 0 || pointers.size >= 2) return;
    pointers.set(event.pointerId, viewPoint(event));
    graphic.setPointerCapture(event.pointerId);
  });
  listen(graphic, 'pointermove', (event) => {
    if (!pointers.has(event.pointerId)) return;
    const before = [...pointers.values()];
    pointers.set(event.pointerId, viewPoint(event));
    const after = [...pointers.values()];
    const oldDistance = distance(before);
    anchor(midpoint(before), midpoint(after), oldDistance > 2 ? zoom * distance(after) / oldDistance : zoom);
  });
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    listen(graphic, name, (event) => pointers.delete(event.pointerId));
  }
  listen(graphic, 'dblclick', (event) => {
    const point = viewPoint(event);
    anchor(point, point, zoom * 1.3);
  });
  return {
    zoom: (direction) => update(x, y, zoom * 1.3 ** direction),
    pan: (dx, dy) => update(x + dx * 60 / zoom, y + dy * 60 / zoom, zoom),
    reset: () => update(WIDTH / 2, HEIGHT / 2, 1),
  };
}

function mountDemo(root, stage, { node, svg }, listen) {
  root.append(node('p', 'clinic-map__notice', 'Fictional demo clinic. This diagram, its entrances, and its routes are examples, not real directions.'));
  const selectors = node('div', 'clinic-map__selectors');
  const origins = node('fieldset', 'clinic-map__starts');
  origins.append(node('legend', '', 'Starting point'));
  const destination = node('label', 'clinic-map__destination', 'Destination');
  const select = node('select', 'clinic-map__entrances');
  for (const entrance of ENTRANCES) {
    const option = node('option', '', entrance.name);
    option.value = entrance.id;
    select.append(option);
  }
  destination.append(select);
  selectors.append(origins, destination);
  const graphic = mapGraphic(svg, 'Fictional clinic site plan. Route and entrance details are listed below the map.');
  const world = svg('g', {});
  graphic.append(world);
  stage.append(graphic);
  const draw = drawDemo(svg, world);
  const nav = controls(node, listen, demoCamera(graphic, world, listen));
  const instructions = node('section', 'clinic-map__directions');
  const routeTitle = node('h3', 'clinic-map__route-title');
  const steps = node('ol', 'clinic-map__steps');
  instructions.setAttribute('aria-live', 'polite');
  instructions.setAttribute('aria-atomic', 'true');
  instructions.append(routeTitle, steps);
  let start = STARTS[0];
  const buttons = STARTS.map((origin) => {
    const button = node('button', 'clinic-map__start', origin.name);
    button.type = 'button';
    listen(button, 'click', () => { if (start !== origin) { start = origin; render(); } });
    origins.append(button);
    return button;
  });
  function render() {
    const entrance = ENTRANCES.find(({ id }) => id === select.value) ?? ENTRANCES[0];
    buttons.forEach((button, index) => button.setAttribute('aria-pressed', String(STARTS[index] === start)));
    routeTitle.textContent = `${start.name} to ${entrance.name}`;
    steps.replaceChildren(...[...start.steps, start[entrance.id].step].map((step) => node('li', '', step)));
    draw(start, entrance);
  }
  listen(select, 'change', render);
  root.append(selectors, stage, nav,
    node('p', 'clinic-map__hint', 'Drag to move the diagram. Pinch, double-click, or use the buttons to zoom. The solid line is the selected route.'),
    instructions);
  render();
}

function mountReal(root, stage, { node, svg }, listen, clinic, styleUrl, onPick, plannerFactory, plannerOptions) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const title = typeof clinic.name === 'string' && clinic.name.trim() ? clinic.name.trim() : 'Clinic';
  let point = coordinates(clinic.lat, clinic.lon);
  let map, marker, meetingMarker, host, timer, resizeObserver;
  let ready = false;
  let destroyed = false;
  let unavailable = !styleUrl;
  let latInput, lonInput;
  let planner;
  let picking = false;
  let meetingPlacement = false;
  let meetingPoint = null;
  let selection = {};
  let paintedRoute = null;
  const endpoints = new Map();
  const routeSource = 'visit-walking-route';

  function drawWalkingRoute() {
    if (!ready || !plannerFactory) return;
    for (const [key, color, label] of [['start', '#075d90', 'Walking start'], ['entrance', '#047d78', selection.entrance?.addedByYou ? `${selection.entrance.name} (Added by you)` : 'Entrance point, not verified']]) {
      const selected = selection[key];
      const location = selected && coordinates(selected.lat, selected.lon);
      if (!location || Math.abs(location.lat) > MERCATOR_LIMIT) {
        endpoints.get(key)?.remove();
        endpoints.delete(key);
        continue;
      }
      if (!endpoints.has(key)) {
        const pinMarker = new win.maplibregl.Marker({ color });
        endpoints.set(key, pinMarker.setLngLat([location.lon, location.lat]).addTo(map));
      } else endpoints.get(key).setLngLat([location.lon, location.lat]);
      endpoints.get(key).getElement().setAttribute('aria-label', label);
    }
    const line = selection.route?.coordinates;
    const source = map.getSource(routeSource);
    const data = { type: 'FeatureCollection', features: line?.length >= 2
      ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } }] : [] };
    if (source) source.setData(data);
    else if (data.features.length) {
      map.addSource(routeSource, { type: 'geojson', data });
      for (const [id, color, width] of [['visit-route-halo', '#fff', 9], ['visit-route-line', '#067e72', 5]]) {
        map.addLayer({ id, type: 'line', source: routeSource, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': color, 'line-width': width } });
      }
    }
    if (line?.length >= 2 && selection.route !== paintedRoute) {
      const origin = line[0][0];
      const bounds = [[origin, line[0][1]], [origin, line[0][1]]];
      const displayPoints = [...line, ...[selection.start, selection.entrance].filter(Boolean).map(p => [p.lon, p.lat])];
      for (const [lon, lat] of displayPoints) {
        const nearbyLon = origin + wrapLongitude(lon - origin);
        bounds[0][0] = Math.min(bounds[0][0], nearbyLon);
        bounds[0][1] = Math.min(bounds[0][1], lat);
        bounds[1][0] = Math.max(bounds[1][0], nearbyLon);
        bounds[1][1] = Math.max(bounds[1][1], lat);
      }
      map.fitBounds(bounds, { padding: 38, maxZoom: 19, duration: 0 });
    }
    paintedRoute = selection.route;
  }

  function drawMeetingPoint() {
    if (!ready) return;
    const location = meetingPoint && coordinates(meetingPoint.lat, meetingPoint.lon);
    if (!location || Math.abs(location.lat) > MERCATOR_LIMIT) {
      meetingMarker?.remove();
      meetingMarker = undefined;
      return;
    }
    if (!meetingMarker) {
      const element = node('div', 'clinic-map__meeting-marker');
      element.setAttribute('role', 'img');
      const icon = svg('svg', { width: 28, height: 28, viewBox: '0 0 28 28', 'aria-hidden': 'true' });
      icon.append(svg('path', { d: 'M14 1.5 26.5 14 14 26.5 1.5 14Z', fill: '#6d2a83', stroke: '#fff', 'stroke-width': 2 }),
        svg('circle', { cx: 14, cy: 14, r: 3, fill: '#fff' }));
      element.append(icon);
      meetingMarker = new win.maplibregl.Marker({ element }).setLngLat([location.lon, location.lat]).addTo(map);
    } else meetingMarker.setLngLat([location.lon, location.lat]);
    meetingMarker.getElement().setAttribute('aria-label', meetingPoint.label ? `Meeting point: ${meetingPoint.label}` : 'Meeting point draft');
  }

  function setPickMode(active, target) {
    picking = active;
    meetingPlacement = active && target === 'meeting';
    if (ready) {
      map.getCanvas().style.cursor = active ? 'crosshair' : '';
      if (active) stage.scrollIntoView?.({ block: 'nearest' });
      if (meetingPlacement) stage.focus?.({ preventScroll: true });
    }
    render();
  }

  const graphic = mapGraphic(svg, 'Coordinate-only clinic location');
  graphic.setAttribute('aria-hidden', 'true');
  graphic.append(svg('rect', { width: WIDTH, height: HEIGHT, fill: '#e9f3f6' }));
  const pin = svg('g', { class: 'clinic-map__pin', transform: 'translate(360 235)' });
  pin.append(svg('ellipse', { cx: 0, cy: 63, rx: 43, ry: 10, fill: '#c1d9e4' }),
    svg('path', { d: 'M 0 60 C -14 39 -44 11 -44 -12 A 44 44 0 1 1 44 -12 C 44 11 14 39 0 60 Z', fill: '#176277', stroke: '#fff', 'stroke-width': 5 }),
    svg('circle', { cy: -12, r: 15, fill: '#fff' }));
  graphic.append(pin);
  stage.append(graphic);
  const note = node('p', 'clinic-map__notice', 'This pin shows only the supplied location. Confirm entrances, routes, and accessibility with the clinic.');
  const location = node('p', 'clinic-map__coordinates');
  if (onPick) location.setAttribute('aria-live', 'polite');
  const status = node('p', 'clinic-map__status');
  status.setAttribute('role', 'status');
  if (plannerFactory) {
    stage.tabIndex = -1;
    stage.setAttribute('role', 'group');
    stage.setAttribute('aria-label', 'Clinic map placement area');
    listen(stage, 'keydown', event => {
      if (!meetingPlacement || event.key !== 'Escape') return;
      event.preventDefault();
      planner?.cancelPick?.();
    });
  }
  const nav = controls(node, listen, {
    zoom: (step) => { if (ready) map.setZoom(map.getZoom() + step); },
    pan: (dx, dy) => { if (ready) map.panBy([dx * 80, dy * 80], { duration: 0 }); },
    reset: () => { if (ready) map.jumpTo({ center: [point.lon, point.lat], zoom: 16 }); },
  });
  root.append(stage, nav, location, status, note);

  function syncInputs() {
    if (!latInput) return;
    latInput.value = point?.lat ?? '';
    lonInput.value = point?.lon ?? '';
  }

  function render() {
    graphic.style.visibility = ready ? 'hidden' : '';
    pin.setAttribute('visibility', point ? 'visible' : 'hidden');
    for (const button of nav.children) button.disabled = !ready;
    nav.hidden = !ready;
    location.textContent = point ? `Latitude ${point.lat}, longitude ${point.lon}` : 'No clinic coordinates are set.';
    status.textContent = ready
      ? (onPick ? 'Click or tap the map, drag the pin, or use the coordinate form to move it.'
        : meetingPlacement ? 'Click or tap the map to place the meeting point, or press Escape to cancel.'
          : picking ? 'Click or tap the map to place the point.' : '')
      : map ? 'Loading the street map…'
        : point ? 'Street map unavailable. The diagram shows the clinic pin only.' : '';
  }

  function stopMap() {
    ready = false;
    win?.clearTimeout(timer);
    resizeObserver?.disconnect();
    resizeObserver = undefined;
    marker?.remove();
    marker = undefined;
    meetingMarker?.remove();
    meetingMarker = undefined;
    for (const endpoint of endpoints.values()) endpoint.remove();
    endpoints.clear();
    paintedRoute = null;
    const active = map;
    map = undefined;
    active?.remove();
    host?.remove();
    host = undefined;
  }

  function applyPoint(next, center = false) {
    if (!next || destroyed) return;
    point = next;
    if (map && Math.abs(point.lat) > MERCATOR_LIMIT) stopMap();
    marker?.setLngLat([point.lon, point.lat]);
    if (map && (center || !ready)) map.setCenter([point.lon, point.lat]);
    syncInputs();
    render();
    startMap();
    onPick({ ...point });
  }

  function startMap() {
    if (destroyed || map || unavailable || !point || Math.abs(point.lat) > MERCATOR_LIMIT) return;
    const lib = win?.maplibregl;
    if (!lib?.Map || !lib?.Marker) return;
    host = node('div', 'clinic-map__live');
    Object.assign(host.style, { position: 'absolute', inset: '0', visibility: 'hidden' });
    host.setAttribute('aria-hidden', 'true');
    stage.style.position = 'relative';
    stage.append(host);
    const fail = () => {
      unavailable = true;
      stopMap();
      render();
    };
    try {
      const active = new lib.Map({
        container: host, style: styleUrl, center: [point.lon, point.lat], zoom: 16,
        dragRotate: false, pitchWithRotate: false, touchPitch: false, maxPitch: 0, cooperativeGestures: true,
      });
      map = active;
      active.touchZoomRotate?.disableRotation();
      active.keyboard?.disableRotation?.();
      active.on('error', (event) => {
        // A failed tile is not the same as a missing style. Keep an already usable map.
        if (map === active && !ready && !event.sourceId && !event.tile) fail();
      });
      active.on('load', () => {
        if (map !== active) return;
        try {
          marker = new lib.Marker({ color: '#176277', draggable: Boolean(onPick) })
            .setLngLat([point.lon, point.lat]).addTo(active);
          marker.getElement().setAttribute('aria-label', `${title} location pin`);
          active.getCanvas().setAttribute('aria-label', `${title} street map`);
          if (onPick) {
            marker.on('dragend', () => {
              const { lat, lng } = marker.getLngLat();
              applyPoint(coordinates(lat, wrapLongitude(lng)));
            });
            active.on('click', ({ lngLat: { lat, lng } }) => applyPoint(coordinates(lat, wrapLongitude(lng))));
          }
          if (planner) {
            active.on('click', ({ lngLat: { lat, lng } }) => {
              const picked = coordinates(lat, wrapLongitude(lng));
              if (picking && picked) planner.pick(picked);
            });
          }
          win.clearTimeout(timer);
          ready = true;
          if (picking) active.getCanvas().style.cursor = 'crosshair';
          drawWalkingRoute();
          drawMeetingPoint();
          host.style.visibility = '';
          host.removeAttribute('aria-hidden');
          if (win.ResizeObserver) {
            resizeObserver = new win.ResizeObserver(() => { if (map === active && ready) active.resize(); });
            resizeObserver.observe(stage);
          }
          active.resize();
          render();
        } catch {
          fail();
        }
      });
      timer = win.setTimeout(() => { if (map === active && !ready) fail(); }, 12000);
      render();
    } catch {
      fail();
    }
  }

  if (onPick) {
    const nested = Boolean(root.parentElement.closest('form'));
    const form = node(nested ? 'div' : 'form', 'clinic-map__coordinate-form');
    const fields = node('fieldset', 'clinic-map__coordinate-fields');
    fields.append(node('legend', '', 'Set clinic coordinates'));
    const input = (name, max) => {
      const label = node('label', 'clinic-map__coordinate-field', name);
      const field = node('input', 'clinic-map__coordinate-input');
      Object.assign(field, { type: 'number', inputMode: 'decimal', name: name.toLowerCase(), min: -max, max, step: 'any', required: true });
      // An explicit empty form owner keeps these controls out of the outer form's data and validation.
      if (nested) field.setAttribute('form', '');
      label.append(field);
      fields.append(label);
      return field;
    };
    latInput = input('Latitude', 90);
    lonInput = input('Longitude', 180);
    const submit = node('button', 'clinic-map__coordinate-submit', 'Set clinic pin');
    submit.type = nested ? 'button' : 'submit';
    fields.append(submit);
    form.append(fields);
    const submitPoint = (event) => {
      event.preventDefault();
      if (latInput.reportValidity() && lonInput.reportValidity()) applyPoint(coordinates(latInput.value, lonInput.value), true);
    };
    if (nested) {
      listen(submit, 'click', submitPoint);
      listen(fields, 'keydown', (event) => {
        if (event.key === 'Enter' && (event.target === latInput || event.target === lonInput)) submitPoint(event);
      });
    } else {
      listen(form, 'submit', submitPoint);
    }
    root.append(form);
  }

  if (plannerFactory) {
    const controls = node('div', 'clinic-map__planner');
    root.insertBefore(controls, stage);
    planner = plannerFactory(controls, {
      ...plannerOptions,
      clinic,
      canPlaceMeetingPoint: () => ready,
      onPickMode: setPickMode,
      onUpdate(next) { selection = next; drawWalkingRoute(); },
      onMeetingPointUpdate(next) { meetingPoint = next; drawMeetingPoint(); },
    });
  }

  syncInputs();
  render();
  startMap();
  // A deferred CDN script may not have executed yet when the app first mounts.
  if (win && styleUrl && !win.maplibregl && doc.readyState !== 'complete') listen(win, 'load', startMap, { once: true });
  return () => { destroyed = true; planner?.destroy(); stopMap(); };
}

/** Mount a clinic map. For non-demo maps, onPick receives a fresh { lat, lon } for each user selection. */
export function mountClinicMap(container, {
  clinic = {}, styleUrl, demo = false, onPick, plannerFactory, getSavedEntrance, onSavedEntranceChange,
  getMeetingPoint, onMeetingPointChange, getMeetingTime,
} = {}) {
  const doc = container.ownerDocument;
  const api = ui(doc);
  const { node } = api;
  const events = new doc.defaultView.AbortController();
  const listen = (el, type, listener, options) => el.addEventListener(type, listener, { ...options, signal: events.signal });
  const root = node('section', `clinic-map clinic-map--${demo ? 'demo' : 'real'}`);
  root.setAttribute('aria-label', demo ? 'Fictional demo clinic map' : 'Clinic map');
  const name = typeof clinic?.name === 'string' ? clinic.name.trim() : '';
  root.append(node('h2', 'clinic-map__title', demo ? 'Demo clinic map' : name || 'Clinic location'));
  if (!demo && typeof clinic?.address === 'string' && clinic.address.trim()) {
    root.append(node('p', 'clinic-map__address', clinic.address.trim()));
  }
  const stage = node('div', 'clinic-map__stage');
  container.append(root);
  let cleanup;
  if (demo) mountDemo(root, stage, api, listen);
  else cleanup = mountReal(root, stage, api, listen, clinic ?? {}, typeof styleUrl === 'string' ? styleUrl.trim() : '',
    typeof onPick === 'function' ? onPick : null, !onPick && typeof plannerFactory === 'function' ? plannerFactory : null,
    { getSavedEntrance, onSavedEntranceChange, getMeetingPoint, onMeetingPointChange, getMeetingTime });
  return () => {
    if (events.signal.aborted) return;
    events.abort();
    cleanup?.();
    root.remove();
  };
}
