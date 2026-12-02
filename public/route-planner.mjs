const arrivalModes = [
  ['stops', 'Bus or tram stop', 'Stop pin'],
  ['parking', 'Parking', 'Parking pin'],
  ['drop-off', 'Drop-off (manual)', 'Drop-off pin'],
];
const categories = ['stops', 'parking', 'entrances'];
const entranceNameLimit = 100;
const meetingLabelLimit = 150;
const validTime = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);

function meetingLabel(input) {
  if (typeof input !== 'string' || /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(input)) return '';
  const label = input.trim();
  return label.length <= meetingLabelLimit ? label : '';
}

function isPoint(point) {
  return Number.isFinite(point?.lat) && Math.abs(point.lat) <= 90 &&
    Number.isFinite(point?.lon) && Math.abs(point.lon) <= 180;
}

function sameCoordinates(a, b) {
  return a?.lat === b?.lat && a?.lon === b?.lon;
}

function samePoint(a, b) {
  return sameCoordinates(a, b) && a?.name === b?.name;
}

function savedDoor(point, input = point?.name) {
  const name = typeof input === 'string' ? input.trim() : '';
  if (!isPoint(point) || !name || name.length > entranceNameLimit || /[\p{Cc}\p{Cs}]/u.test(name)) return null;
  return { lat: point.lat, lon: point.lon, name };
}

function isRoute(body) {
  return Number.isFinite(body?.distance) && body.distance >= 0 &&
    Array.isArray(body.coordinates) && body.coordinates.length >= 2 &&
    body.coordinates.every(pair => Array.isArray(pair) && pair.length === 2 && isPoint({ lon: pair[0], lat: pair[1] }));
}

export function mountRoutePlanner(container, {
  clinic, onUpdate, onPickMode, getSavedEntrance, onSavedEntranceChange, getMeetingPoint, onMeetingPointChange,
  getMeetingTime, onMeetingPointUpdate, canPlaceMeetingPoint = () => true, fetchImpl = fetch,
}) {
  const doc = container.ownerDocument;
  const listeners = new AbortController();
  const clinicPoint = isPoint(clinic) ? { lat: clinic.lat, lon: clinic.lon } : null;
  const canSave = typeof onSavedEntranceChange === 'function';
  let savedEntrance = savedDoor(getSavedEntrance?.());
  let destroyed = false;
  let start = null;
  let entrance = null;
  const sources = { start: null, entrance: null };
  let route = null;
  let pickTarget = null;
  let nearbyRequest = null;
  let routeRequest = null;
  let nearby = null;
  let mode = arrivalModes[0][0];

  function element(tag, hook, text) {
    const node = doc.createElement(tag);
    if (hook) node.className = `route-planner__${hook}`;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function listen(node, event, handler) {
    node.addEventListener(event, handler, { signal: listeners.signal });
  }
  function button(hook, text, click) {
    const node = element('button', hook, text);
    node.className += ' route-planner__button';
    node.type = 'button';
    listen(node, 'click', click);
    return node;
  }
  function status(tag = 'p') {
    const node = element(tag, 'status');
    node.setAttribute('role', 'status');
    return node;
  }
  function labeled(hook, text, control) {
    const label = element('label', 'field');
    if (hook) label.className += ` route-planner__${hook}`;
    label.append(element('span', 'label', text), control);
    return label;
  }
  function option(value, text) {
    const node = element('option', null, text);
    node.value = value;
    return node;
  }

  const root = element('section');
  root.className = 'route-planner';
  root.setAttribute('aria-label', 'Walk to the clinic');
  const privacy = element('p', 'privacy', clinicPoint
    ? `Search nearby sends the clinic coordinates (latitude ${clinicPoint.lat}, longitude ${clinicPoint.lon}) to look up mapped places.`
    : 'Nearby search needs clinic coordinates. You can still set both points manually.');
  const searchButton = button('search', 'Search nearby', searchNearby);
  searchButton.disabled = !clinicPoint;
  const nearbyStatus = status();
  const search = element('div', 'group');
  search.append(privacy, searchButton, nearbyStatus);

  const modeSelect = element('select', 'mode');
  modeSelect.append(...arrivalModes.map(([value, label]) => option(value, label)));
  modeSelect.value = mode;
  listen(modeSelect, 'change', () => {
    const next = modeSelect.value;
    if (next === mode || !arrivalModes.some(([value]) => value === next)) return;
    mode = next;
    setPickTarget(null);
    setPoint('start', null);
  });

  function pointGroup(key, title) {
    const group = element('fieldset', 'group');
    group.className += ` route-planner__${key}`;
    const select = element('select', 'nearby-select');
    const selectField = labeled(null, key === 'start' ? 'Nearby starting point' : 'Mapped entrance (unconfirmed)', select);
    listen(select, 'change', () => {
      if (select.value === '') {
        setPoint(key, null);
      } else {
        const point = nearby?.[key === 'start' ? mode : 'entrances']?.[Number(select.value)];
        if (point) setPoint(key, point, 'mapped');
      }
    });
    const lat = element('input', 'coordinate');
    const lon = element('input', 'coordinate');
    for (const [input, bound] of [[lat, 90], [lon, 180]]) {
      input.type = 'number';
      input.step = 'any';
      input.min = String(-bound);
      input.max = String(bound);
      input.setAttribute('form', ''); // Keep inputs out of any surrounding app form.
    }
    const fieldLabel = key === 'start' ? 'Start' : 'Entrance';
    const coordinateFields = element('div', 'coordinates');
    coordinateFields.append(labeled(null, `${fieldLabel} latitude`, lat), labeled(null, `${fieldLabel} longitude`, lon));
    const selectionStatus = status();
    const placementStatus = status();
    const use = button('use-coordinates', `Use ${key} coordinates`, () => {
      const latValue = lat.value.trim();
      const lonValue = lon.value.trim();
      const point = { lat: Number(latValue), lon: Number(lonValue) };
      if (!latValue || !lonValue || !isPoint(point)) {
        selectionStatus.textContent = 'Enter latitude from −90 to 90 and longitude from −180 to 180.';
        return;
      }
      setPoint(key, { ...point, name: manualName(key) }, 'manual');
    });
    const place = button('place', `Place ${key} on map`, () => setPickTarget(key));
    place.setAttribute('aria-pressed', 'false');
    const cancel = button('cancel', `Cancel ${key} placement`, () => {
      if (pickTarget !== key) return;
      setPickTarget(null);
      place.focus();
    });
    cancel.hidden = true;
    const actions = element('div', 'actions');
    actions.append(use, place, cancel);
    group.append(element('legend', null, title));
    if (key === 'start') group.append(labeled(null, 'Arrival mode', modeSelect));
    group.append(selectField, coordinateFields, actions, selectionStatus, placementStatus);
    return { group, select, selectField, lat, lon, selectionStatus, placementStatus, place, cancel };
  }

  const fields = {
    start: pointGroup('start', 'Starting point'),
    entrance: pointGroup('entrance', 'Clinic entrance'),
  };
  const savedControls = element('div', 'saved-entrance');
  const savedLabel = element('p', 'status');
  const entranceName = element('input', 'entrance-name');
  entranceName.type = 'text';
  entranceName.maxLength = entranceNameLimit;
  entranceName.setAttribute('form', '');
  const nameField = labeled(null, 'Entrance name', entranceName);
  const saveHint = element('p', 'notice', 'Save only if you know this is your entrance. Saving does not confirm it with the clinic.');
  const savedFeedback = status();
  const saveEntrance = button('save-entrance', 'Save my entrance', saveSelectedEntrance);
  const useSaved = button('use-saved-entrance', 'Use saved entrance', selectSavedEntrance);
  const renameEntrance = button('rename-entrance', 'Rename saved entrance', saveSelectedEntrance);
  const removeSaved = button('remove-saved-entrance', 'Remove saved entrance', removeSavedEntrance);
  const savedActions = element('div', 'actions');
  savedActions.append(saveEntrance, useSaved, renameEntrance, removeSaved);
  savedControls.append(savedLabel, nameField, saveHint, savedActions, savedFeedback);
  if (canSave || savedEntrance) fields.entrance.group.append(savedControls);
  const meeting = typeof getMeetingPoint === 'function' || typeof onMeetingPointChange === 'function'
    ? meetingGroup() : null;
  const points = element('div', 'controls');
  points.append(fields.start.group, fields.entrance.group);
  const walkButton = button('route', 'Walk route', findRoute);
  walkButton.disabled = true;
  const routeStatus = status('div');
  const routeMessage = element('p');
  const result = element('p', 'result');
  result.hidden = true;
  routeStatus.append(routeMessage, result);
  const routeActions = element('div', 'actions');
  routeActions.append(walkButton);
  const attribution = element('p', 'attribution');
  const osm = element('a', null, '© OpenStreetMap contributors');
  osm.href = 'https://www.openstreetmap.org/copyright';
  const fixMap = element('a', null, 'Fix the map');
  fixMap.href = 'https://www.openstreetmap.org/fixthemap';
  const routing = element('a', null, 'Routing operator and contact');
  routing.href = 'https://routing.openstreetmap.de/about.html';
  attribution.append(element('span', null, 'Map data: '), osm, element('span', null, ' · '), fixMap,
    element('span', null, ' · '), routing);
  root.append(element('h3', 'title', 'Walk to the clinic'), search, points,
    element('p', 'notice', 'Entrances are not confirmed. Check the right door with the clinic. Walking routes do not verify accessibility or winter conditions.'),
    element('p', 'privacy', 'Walk route sends your selected starting point and entrance coordinates to calculate the route.'),
    routeActions, routeStatus, attribution);
  if (meeting) root.append(meeting.group);
  renderNearbyChoices();
  container.append(root);
  if (savedEntrance) selectSavedEntrance();
  else renderSavedControls();
  meeting?.publish();

  function meetingGroup() {
    const canWrite = typeof onMeetingPointChange === 'function';
    const group = element('fieldset', 'group');
    group.className += ' route-planner__meeting';
    const summary = status();
    const feedback = status();
    let saved = null;
    let draft = null;
    let writing = false;
    let copyAttempt = 0;
    try {
      const point = getMeetingPoint?.();
      const label = meetingLabel(point?.label);
      if (isPoint(point) && label) saved = { lat: point.lat, lon: point.lon, label };
      else if (point != null) feedback.textContent = 'The saved meeting point is invalid.';
    } catch {
      feedback.textContent = 'Could not load the saved meeting point.';
    }

    function input(hook, type) {
      const node = element('input', hook);
      node.type = type;
      node.setAttribute('form', '');
      return node;
    }
    const lat = input('coordinate', 'number');
    const lon = input('coordinate', 'number');
    for (const [field, bound] of [[lat, 90], [lon, 180]]) {
      field.step = 'any';
      field.min = String(-bound);
      field.max = String(bound);
    }
    const label = input('meeting-label', 'text');
    label.maxLength = meetingLabelLimit;
    const labelField = labeled(null, 'Meeting point label', label);
    const time = input('meeting-time', 'time');
    try {
      const value = getMeetingTime?.();
      if (validTime(value)) time.value = value;
    } catch {
      // A missing default does not prevent entering a time manually.
    }
    const message = input('meeting-message', 'text');
    message.readOnly = true;
    const messageField = labeled(null, 'Message to copy manually', message);
    messageField.hidden = true;
    function clearMessage() {
      copyAttempt++;
      message.value = '';
      messageField.hidden = true;
      copyStatus.textContent = '';
    }

    const placementStatus = status();
    const place = button('place', 'Place meeting point on map', () => {
      if (!canPlaceMeetingPoint()) {
        feedback.textContent = 'The street map is not available for placement. Enter coordinates instead.';
        return;
      }
      feedback.textContent = '';
      setPickTarget('meeting');
    });
    place.className += ' route-planner__meeting-place';
    place.setAttribute('aria-pressed', 'false');
    const cancel = button('cancel', 'Cancel meeting point placement', () => {
      if (pickTarget !== 'meeting') return;
      setPickTarget(null);
      place.focus();
    });
    cancel.hidden = true;
    const useSavedDoor = button('meeting-use-entrance', 'Use saved entrance for meeting point', () => {
      if (savedEntrance) setDraft(savedEntrance, 'Saved entrance coordinates added to the draft.');
    });
    const useCoordinates = button('meeting-use-coordinates', 'Use meeting point coordinates', () => {
      const point = readCoordinates();
      if (point) setDraft(point, 'Coordinates added to the draft.');
    });
    const save = button('meeting-save', 'Save meeting point', savePoint);
    const remove = button('meeting-remove', 'Remove meeting point', async () => {
      if (!canWrite || !saved || writing) return;
      const restoreFocus = doc.activeElement === remove;
      if (!await writePoint(null)) return;
      if (restoreFocus && !destroyed) label.focus();
    });
    const copy = button('meeting-copy', 'Copy meeting message', copyMessage);
    const copyStatus = status();
    listen(label, 'input', clearMessage);
    listen(time, 'input', clearMessage);

    const coordinateFields = element('div', 'coordinates');
    coordinateFields.append(labeled(null, 'Meeting point latitude', lat), labeled(null, 'Meeting point longitude', lon));
    const actions = element('div', 'actions');
    actions.append(place, cancel, useCoordinates, useSavedDoor, save, remove);
    group.append(element('legend', null, 'Meeting point'), summary,
      element('p', 'privacy', 'This point is saved on this device and does not change your walk. Copy a message only if you want to share it.'),
      ...(canWrite ? [coordinateFields, labelField, actions, placementStatus] : []),
      feedback, labeled(null, 'Meeting time (optional)', time), copy, copyStatus, messageField);
    renderSaved();

    function publish(point = draft ?? saved) {
      onMeetingPointUpdate?.(point ? { ...point } : null);
    }

    function renderSaved() {
      lat.value = saved ? String(saved.lat) : '';
      lon.value = saved ? String(saved.lon) : '';
      label.value = saved?.label ?? '';
      summary.textContent = saved ? `Saved meeting point: ${saved.label}.` : 'No saved meeting point.';
      remove.hidden = !saved;
      copy.disabled = !saved;
    }

    function setDraft(point, message) {
      if (destroyed || writing || !canWrite) return;
      setPickTarget(null);
      if (destroyed) return;
      draft = { lat: point.lat, lon: point.lon, label: meetingLabel(label.value) };
      lat.value = String(draft.lat);
      lon.value = String(draft.lon);
      feedback.textContent = message;
      label.focus();
      publish();
    }

    function setWriting(active) {
      writing = active;
      for (const control of [lat, lon, label, place, useCoordinates, useSavedDoor, save, remove]) control.disabled = active;
    }

    async function writePoint(next) {
      if (pickTarget === 'meeting') setPickTarget(null);
      if (destroyed) return false;
      feedback.textContent = '';
      writing = true;
      try {
        let result = onMeetingPointChange(next ? { ...next } : null);
        // Synchronous writes shouldn't disable the focused action.
        if (typeof result?.then === 'function') {
          setWriting(true);
          result = await result;
        }
        if (result === false) throw new Error('Write declined');
        if (destroyed) return false;
        saved = next;
        draft = null;
        clearMessage();
        renderSaved();
        feedback.textContent = saved ? 'Meeting point saved.' : 'Meeting point removed.';
        publish();
        return true;
      } catch {
        if (!destroyed) feedback.textContent = next ? 'Could not save the meeting point. Try again.' : 'Could not remove the meeting point. Try again.';
        return false;
      } finally {
        if (!destroyed) setWriting(false);
      }
    }

    function readCoordinates() {
      const point = { lat: Number(lat.value), lon: Number(lon.value) };
      if (lat.value.trim() && lon.value.trim() && isPoint(point)) return point;
      feedback.textContent = 'Enter latitude from −90 to 90 and longitude from −180 to 180.';
      (!lat.value.trim() || !Number.isFinite(point.lat) || Math.abs(point.lat) > 90 ? lat : lon).focus();
      return null;
    }

    function savePoint() {
      if (destroyed || !canWrite || writing) return;
      const point = readCoordinates();
      if (!point) return;
      const next = { ...point, label: meetingLabel(label.value) };
      if (!next.label) {
        feedback.textContent = `Enter a meeting point label from 1 to ${meetingLabelLimit} characters without line breaks or control characters.`;
        label.focus();
        return;
      }
      writePoint(next);
    }

    async function copyMessage() {
      if (destroyed || !saved) return;
      clearMessage();
      if ((time.value && !validTime(time.value)) || time.validity?.badInput) {
        copyStatus.textContent = 'Enter a valid meeting time or leave it blank.';
        time.focus();
        return;
      }
      const attempt = copyAttempt;
      const text = `Let’s meet at ${saved.label}${time.value ? ` at ${time.value}` : ''}.`;
      try {
        const clipboard = doc.defaultView?.navigator?.clipboard;
        if (!clipboard?.writeText) throw new Error('Clipboard unavailable');
        await clipboard.writeText(text);
        if (!destroyed && copyAttempt === attempt) copyStatus.textContent = 'Meeting message copied.';
      } catch {
        if (destroyed || copyAttempt !== attempt) return;
        message.value = text;
        messageField.hidden = false;
        message.focus();
        message.select?.();
        copyStatus.textContent = 'Could not copy automatically. Copy the selected message manually.';
      }
    }

    return {
      group, place, cancel, placementStatus, useSavedDoor, publish,
      pick(point) { setDraft(point, 'Map point added to the draft.'); },
    };
  }

  function renderSavedControls() {
    const usingSaved = sources.entrance === 'saved';
    savedLabel.textContent = savedEntrance && !usingSaved ? `Saved entrance: ${savedEntrance.name} (Added by you).` : '';
    nameField.hidden = !canSave || !entrance;
    saveHint.hidden = !canSave || usingSaved;
    saveEntrance.hidden = !canSave || usingSaved;
    saveEntrance.disabled = !entrance;
    useSaved.hidden = !savedEntrance || usingSaved;
    renameEntrance.hidden = !canSave || !usingSaved;
    removeSaved.hidden = !canSave || !savedEntrance;
    entranceName.value = entrance ? (savedDoor(entrance)?.name ?? 'My entrance') : '';
    savedFeedback.textContent = '';
    if (meeting) meeting.useSavedDoor.hidden = !savedEntrance;
  }

  function selectSavedEntrance() {
    if (destroyed || !savedEntrance) return;
    const restoreFocus = doc.activeElement === useSaved;
    setPoint('entrance', { ...savedEntrance, addedByYou: true }, 'saved');
    if (restoreFocus && !destroyed) (canSave ? entranceName : fields.entrance.place).focus();
  }

  function saveSelectedEntrance() {
    if (destroyed || !canSave || !entrance) return;
    const door = savedDoor(entrance, entranceName.value);
    if (!door) {
      savedFeedback.textContent = 'Enter an entrance name from 1 to 100 characters without control characters.';
      entranceName.focus();
      return;
    }
    const renaming = sources.entrance === 'saved';
    const restoreFocus = doc.activeElement === saveEntrance;
    if (!renaming || !samePoint(savedEntrance, door)) {
      onSavedEntranceChange({ ...door });
      if (destroyed) return;
      savedEntrance = door;
      selectSavedEntrance();
      if (destroyed) return;
    }
    entranceName.value = door.name;
    savedFeedback.textContent = renaming ? 'Saved entrance name updated.' : 'Entrance saved.';
    if (restoreFocus) renameEntrance.focus();
  }

  function removeSavedEntrance() {
    if (destroyed || !canSave || !savedEntrance) return;
    const restoreFocus = doc.activeElement === removeSaved;
    onSavedEntranceChange(null);
    if (destroyed) return;
    savedEntrance = null;
    if (sources.entrance === 'saved') setPoint('entrance', null);
    else renderSavedControls();
    if (destroyed) return;
    savedFeedback.textContent = 'Saved entrance removed.';
    if (restoreFocus) (entrance ? entranceName : fields.entrance.place).focus();
  }

  function manualName(key) {
    return key === 'entrance' ? 'Entrance pin' : arrivalModes.find(([value]) => value === mode)[2];
  }

  function renderNearbyChoices() {
    for (const key of ['start', 'entrance']) {
      const { select, selectField } = fields[key];
      const isStart = key === 'start';
      const manualOnly = isStart && mode === 'drop-off';
      selectField.hidden = manualOnly;
      const choices = nearby?.[isStart ? mode : 'entrances'] ?? [];
      select.disabled = manualOnly || choices.length === 0;
      const label = choices.length ? (isStart ? 'Choose a starting point' : 'Choose an entrance')
        : nearby ? 'No mapped places found' : clinicPoint ? 'Search nearby to see choices' : 'Nearby search unavailable';
      select.replaceChildren(option('', label), ...choices.map((point, index) =>
        option(String(index), isStart ? point.name : `${point.name} (unconfirmed)`)));
      const selected = isStart ? start : entrance;
      const match = sources[key] === 'mapped' ? choices.findIndex(point => samePoint(point, selected)) : -1;
      select.value = match < 0 ? '' : String(match);
    }
  }

  function setPickTarget(key) {
    if (pickTarget === key) return;
    const previous = pickTarget;
    pickTarget = key;
    for (const [fieldKey, field] of Object.entries(meeting ? { ...fields, meeting } : fields)) {
      const active = key === fieldKey;
      field.place.setAttribute('aria-pressed', String(active));
      field.cancel.hidden = !active;
      const target = fieldKey === 'meeting' ? 'meeting point' : fieldKey;
      field.placementStatus.textContent = active ? `Choose the ${target} on the map, or cancel placement.` : '';
    }
    if (key === 'meeting') onPickMode?.(true, 'meeting');
    else if (previous === null || key === null || previous === 'meeting') onPickMode?.(key !== null);
  }

  function renderRoute() {
    walkButton.disabled = !start || !entrance || routeRequest !== null;
    result.hidden = !route;
    result.textContent = route ? `Estimated walking distance: ${route.distance >= 1000
      ? `${(route.distance / 1000).toFixed(1)} km` : `${Math.round(route.distance)} m`}` : '';
  }

  function publish() {
    onUpdate?.({ start, entrance, route });
  }

  function setPoint(key, point, source = null) {
    if (destroyed) return;
    setPickTarget(null);
    if (destroyed) return;
    const previous = key === 'start' ? start : entrance;
    const changed = !samePoint(previous, point) || sources[key] !== source;
    sources[key] = source;
    if (key === 'start') start = point;
    else entrance = point;
    const field = fields[key];
    field.lat.value = point ? String(point.lat) : '';
    field.lon.value = point ? String(point.lon) : '';
    const provenance = key === 'start' ? '' : source === 'saved' ? ' (Added by you)' : ' (unconfirmed)';
    field.selectionStatus.textContent = point ? `${key === 'start' ? 'Start' : 'Entrance'}: ${point.name}${provenance}.` : '';
    renderNearbyChoices();
    if (key === 'entrance') renderSavedControls();
    if (!changed) return;
    if (!sameCoordinates(previous, point)) {
      routeRequest?.abort();
      routeRequest = null;
      route = null;
      routeMessage.textContent = '';
      renderRoute();
    }
    publish();
  }

  async function searchNearby() {
    if (!clinicPoint || nearbyRequest || destroyed) return;
    const request = nearbyRequest = new AbortController();
    searchButton.disabled = true;
    nearbyStatus.textContent = 'Searching nearby…';
    try {
      const response = await fetchImpl(`/api/nearby?${new URLSearchParams(clinicPoint)}`, { signal: request.signal });
      if (nearbyRequest !== request) return;
      const body = await response.json();
      if (nearbyRequest !== request) return;
      if (!response.ok || body?.error || !categories.every(key => Array.isArray(body?.[key]))) {
        throw new Error('Nearby places unavailable');
      }
      nearby = Object.fromEntries(categories.map(key => [key, body[key]
        .filter(point => isPoint(point) && typeof point.name === 'string' && point.name.trim())
        .map(({ lat, lon, name }) => ({ lat, lon, name }))]));
      renderNearbyChoices();
      nearbyStatus.textContent = categories.some(key => nearby[key].length)
        ? 'Nearby search complete. Choose a mapped place or set a point manually.'
        : 'No nearby places found. You can set both points manually.';
    } catch {
      if (nearbyRequest === request) nearbyStatus.textContent = 'Nearby search is unavailable. Try again or set a point manually.';
    } finally {
      if (nearbyRequest === request) {
        nearbyRequest = null;
        searchButton.disabled = false;
      }
    }
  }

  async function findRoute() {
    if (!start || !entrance || routeRequest || destroyed) return;
    const request = routeRequest = new AbortController();
    const params = new URLSearchParams({ fromLat: start.lat, fromLon: start.lon, toLat: entrance.lat, toLon: entrance.lon });
    const hadRoute = route !== null;
    route = null;
    renderRoute();
    routeMessage.textContent = 'Finding a walking route…';
    if (hadRoute) publish();
    if (routeRequest !== request) return;
    try {
      const response = await fetchImpl(`/api/walking-route?${params}`, { signal: request.signal });
      if (routeRequest !== request) return;
      const body = await response.json();
      if (routeRequest !== request) return;
      if (response.status === 404) {
        routeMessage.textContent = 'No walking route was found. Try a different start or entrance.';
      } else if (response.status === 400) {
        routeMessage.textContent = 'Choose two different points within 1 km of each other.';
      } else if (!response.ok || body?.error || !isRoute(body)) {
        throw new Error('Walking route unavailable');
      } else {
        route = { distance: body.distance, coordinates: body.coordinates };
        routeMessage.textContent = 'Walking route found.';
      }
    } catch {
      if (routeRequest !== request) return;
      routeMessage.textContent = 'Walking directions are not available right now. Try again shortly.';
    }
    routeRequest = null;
    renderRoute();
    if (route) publish();
  }

  return {
    pick(point) {
      if (destroyed || !pickTarget || !isPoint(point)) return;
      if (pickTarget === 'meeting') {
        meeting.pick(point);
        return;
      }
      const { lat, lon } = point;
      setPoint(pickTarget, { lat, lon, name: manualName(pickTarget) }, 'manual');
    },
    cancelPick() {
      if (!destroyed && pickTarget === 'meeting') meeting.cancel.click();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      nearbyRequest?.abort();
      routeRequest?.abort();
      nearbyRequest = routeRequest = null;
      listeners.abort();
      setPickTarget(null);
      root.remove();
    },
  };
}
