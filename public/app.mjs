import { STORAGE_KEY, checkSummary, checkedPackingItems, clinicKey, clockLabel, dayLabel, getMeetingPoint, getPackingItems, getSavedEntrance, loadState, newId, nextVisit, normalizeLeaveBy, normalizePostVisitNote, setMeetingPoint, setPackingChecked, setPackingItems, setSavedEntrance, todayIn, validateBackup, validTimezone, visitNotes } from './state.mjs';
import { appointmentCalendar, appointmentInstants, departureTimes } from './calendar.mjs';
import { mountClinicMap } from './map.mjs';
import { mountRoutePlanner } from './route-planner.mjs';

const main = document.querySelector('#main-content');
const nav = document.querySelector('#main-nav');
const dialog = document.querySelector('#app-dialog');
const backupInput = document.querySelector('#backup-input');
const announcer = document.querySelector('#announcer');
const initial = loadState({ getItem: key => localStorage.getItem(key) });
let personal = initial.state;
let config = {};
let unmountMap = null;
let summaryDraft = null;
let summaryRequest = null;
let aiError = '';
let storageWarning = initial.warning;
let selectedClinic = null;
let searchResults = [];
let currentPage = '';
let mapRevision = 0;

const icons = {
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>', calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-13 5h2m4 0h2"/>',
  book: '<path d="M6 3h13a1 1 0 0 1 1 1v16H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Zm0 14h14M8 7h7m-7 4h5"/>',
  map: '<path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  file: '<path d="M7 3h7l4 4v14H6V4a1 1 0 0 1 1-1Zm7 0v5h4M9 13h6m-6 4h6"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
  spark: '<path d="M12 2c0 6 4 10 10 10-6 0-10 4-10 10 0-6-4-10-10-10 6 0 10-4 10-10Z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', check: '<path d="m5 12 4 4L19 6"/>', clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M5 16v3a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3"/>',
  download: '<path d="M12 4v12m-5-5 5 5 5-5M5 16v3a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3"/>',
  print: '<path d="M7 8V3h10v5M7 17H4v-7h16v7h-3m-10-3h10v7H7Zm-1-2h1"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="m10 3-.6 2-2 .9-1.8-1-2 2 1 1.8-.9 2-2 .6v2.8l2 .6.9 2-1 1.8 2 2 1.8-1 2 .9.6 2h2.8l.6-2 2-.9 1.8 1 2-2-1-1.8.9-2 2-.6v-2.8l-2-.6-.9-2 1-1.8-2-2-1.8 1-2-.9-.6-2Z"/>',
  back: '<path d="M20 12H5m6-6-6 6 6 6"/>', close: '<path d="m6 6 12 12M18 6 6 18"/>'
};
const icon = (name, size = 20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] ?? ''}</svg>`;
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const data = () => personal;
const count = (n, singular, plural = `${singular}s`) => `${n} ${n === 1 ? singular : plural}`;
const field = (name, label, attrs = '', value = '') => `<label class="field"><span>${label}</span><input name="${name}" ${attrs} value="${escape(value)}"></label>`;
const action = (name, label, symbol, cls = 'button-secondary') => `<button type="button" class="button ${cls}" data-action="${name}">${symbol ? icon(symbol, 17) : ''}${label}</button>`;
const jump = (page, label, symbol, cls = 'button-secondary') => `<a class="button ${cls}" href="#${page}">${symbol ? icon(symbol, 17) : ''}${label}</a>`;
const hint = (text, symbol = 'lock') => `<div class="notice">${icon(symbol, 18)}<p>${text}</p></div>`;
const noData = (name, message) => `<div class="empty"><span class="feature-icon">${icon(name)}</span><p>${message}</p></div>`;
const defaultZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const localDay = () => todayIn(data().profile?.clinic.timezone || defaultZone());

function say(message) { announcer.textContent = message; }
function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(personal)); storageWarning = ''; return true; }
  catch { storageWarning = 'This browser could not save your changes. Download a backup before you close the site.'; say(storageWarning); return false; }
}
function go(page) {
  if (location.hash === `#${page}`) render();
  else location.hash = page;
}
function restartMap() { unmountMap?.(); unmountMap = null; mapRevision++; }
function mountMap(element, opts) {
  if (!element) return;
  const revision = ++mapRevision;
  unmountMap?.();
  unmountMap = mountClinicMap(element, { ...opts, styleUrl: config.mapStyleUrl });
  if (!config.mapStyleUrl) configReady.then(() => {
    if (!config.mapStyleUrl || revision !== mapRevision || !element.isConnected) return;
    unmountMap?.();
    unmountMap = mountClinicMap(element, { ...opts, styleUrl: config.mapStyleUrl });
  });
}

const winterArt = `<svg class="winter-art" viewBox="0 0 600 390" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><linearGradient id="hillGradient" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#adf3dd" stop-opacity=".94"/><stop offset="1" stop-color="#72c5b9" stop-opacity=".4"/></linearGradient><linearGradient id="treeGradient" x1="0" x2="1" y1="0" y2="1"><stop stop-color="#b3ecd8"/><stop offset="1" stop-color="#448f88"/></linearGradient><g id="winterTree"><path d="M0 0 24 41H13l19 28H17l24 35H-41l24-35h-15l19-28h-11Z" fill="url(#treeGradient)"/><path d="M0 0 24 41H13L0 28l-13 13h-11ZM-15 59l-17 10h15l17-8 17 8h15L15 59Z" fill="#e0ffef" opacity=".64"/><path d="M0 83v29" stroke="#316c67" stroke-width="3" stroke-linecap="round"/></g><g id="tinyStar" fill="#e7fff5"><path d="M0-9Q2-2 9 0 2 2 0 9-2 2-9 0-2-2 0-9Z"/></g></defs><circle cx="459" cy="97" r="44" fill="#b6f4df" opacity=".17"/><circle cx="459" cy="97" r="30" fill="#c5f4dd" opacity=".2"/><circle cx="459" cy="97" r="19" fill="#ddf9e3" opacity=".75"/><path d="M0 312 104 224l51 36 111-124 67 64 41-40 143 128 83-50v152H0Z" fill="#bdf7df" opacity=".11"/><path d="m180 231 86-95 21 20-22-5-21 30-11-4-28 43m128-20 41-40 51 46-33-17-19-13-23 31Z" fill="#d5ffe9" opacity=".2"/><path d="M0 331q118-61 246-10t354-42v111H0Z" fill="#86dbc7" opacity=".28"/><path d="M11 362q163-40 293-21t296-40v89H11Z" fill="url(#hillGradient)" opacity=".72"/><path d="M237 389c7-23 78-19 139-39 80-26 41-35 87-53" fill="none" stroke="#ebfff6" stroke-opacity=".58" stroke-width="3" stroke-dasharray="6 8"/><use href="#winterTree" transform="translate(481 249) scale(.76)"/><use href="#winterTree" transform="translate(540 221) scale(1.28)"/><use href="#winterTree" transform="translate(582 259) scale(.91)"/><use href="#winterTree" transform="translate(414 268) scale(.55)"/><use href="#winterTree" transform="translate(303 279) scale(.42)" opacity=".55"/><use href="#tinyStar" transform="translate(339 83)"/><use href="#tinyStar" transform="translate(530 136) scale(.7)"/><use href="#tinyStar" transform="translate(394 116) scale(.55)"/><use href="#tinyStar" transform="translate(557 69) scale(.9)"/><g fill="#c6f5e4" opacity=".7"><circle cx="478" cy="160" r="2"/><circle cx="366" cy="55" r="2.2"/><circle cx="517" cy="98" r="1.9"/><circle cx="299" cy="124" r="1.8"/><circle cx="568" cy="179" r="2"/><circle cx="399" cy="151" r="1.6"/><circle cx="586" cy="107" r="1.6"/></g></svg>`;

function top(prefix, title, desc, controls = '') {
  return `<div class="page-heading"><div><p class="eyebrow"><span>✦</span> ${prefix}</p><h1>${title}</h1><p>${desc}</p></div>${controls}</div>`;
}
function welcome() {
  return `<section class="welcome-hero">${winterArt}<div class="welcome-content"><span class="hero-tag"><span aria-hidden="true">❄</span> A LITTLE HELP FOR WINTER</span><h1>A calmer way<br>to get to your <em>visit.</em></h1><p>Keep notes, plan what to tell your doctor, and find the clinic door. All in one place.</p><div class="actions welcome-actions">${jump('setup', 'Create profile', 'plus', 'button-light')}${action('restore', 'Restore from file', 'upload', 'button-glass')}</div></div></section><section class="welcome-features" aria-label="What you can do"><article class="card feature"><span class="feature-icon">${icon('calendar')}</span><div><h2>Plan your visit</h2><p>Save the time and see a reminder when you open the site that day.</p></div></article><article class="card feature"><span class="feature-icon mint">${icon('book')}</span><div><h2>Keep a diary</h2><p>Write down what happened and what you want to ask.</p></div></article><article class="card feature"><span class="feature-icon blue">${icon('map')}</span><div><h2>Find the clinic</h2><p>See the clinic on a map and save a place to meet.</p></div></article></section>${hint('Your diary stays on this device unless you choose to export it or send selected text to AI.')}`;
}

function setup() {
  const p = personal.profile;
  return `${top('GET STARTED', p ? 'Edit your local profile' : 'Create your profile', 'Your profile stays on this device. You do not need an email or password.', jump('home', 'Back', 'back', 'button-text'))}
  <div class="setup-layout"><form id="profile-form" class="card form-card"><h2>About you</h2>${field('name', 'Name or nickname', 'required maxlength="70" autocomplete="off" placeholder="For example, Alex"', p?.name)}
  <h2>Find your clinic</h2><div class="field"><label for="clinic-query">Clinic name and city</label><div class="field-line"><input id="clinic-query" maxlength="120" placeholder="For example, City Hospital, Omsk" autocomplete="off">${action('search', 'Search', 'map')}</div></div><p class="field-help">Only the clinic name or address goes to <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>.</p><div id="clinic-results" aria-live="polite"></div><div id="chosen-clinic"></div>
  <details id="manual-clinic" class="manual-box"><summary>Can’t find it? Set a pin</summary><p class="field-help">Choose a spot on the map or enter its coordinates.</p><div id="pin-map"></div><div class="field-grid">${field('latitude','Latitude','type="number" step="any" min="-90" max="90" placeholder="54.99"')}${field('longitude','Longitude','type="number" step="any" min="-180" max="180" placeholder="73.37"')}</div>${field('clinicName','Name for this pin','maxlength="160" placeholder="My clinic"')}${action('set-pin', 'Use this pin', 'check')}</details>
  <h2>${p ? 'Clinic time' : 'First visit'}</h2>${field('timezone','Clinic time zone','required list="zones" maxlength="80"',p?.clinic.timezone || defaultZone())}<datalist id="zones">${[...new Set([defaultZone(),'Asia/Omsk','Asia/Almaty','Europe/Moscow','Europe/Riga','Europe/London','America/New_York','UTC'])].map(x => `<option value="${escape(x)}"></option>`).join('')}</datalist>
  ${p ? '' : `<div class="field-grid">${field('date','Visit date','type="date" required',todayIn(defaultZone()))}${field('time','Visit time','type="time" required','14:30')}</div>`}<p id="profile-error" class="error" role="alert" hidden></p><button class="button button-primary" type="submit">${icon('check',17)}${p ? 'Save changes' : 'Save my profile'}</button></form>
  <aside class="card setup-aside"><span class="feature-icon">${icon('lock',24)}</span><h2>Yours to keep</h2><p>No cloud account. Download a backup if you want to move your diary to another device.</p></aside></div>`;
}
function renderClinicChoice() {
  const node = document.querySelector('#chosen-clinic');
  if (!node) return;
  node.innerHTML = selectedClinic ? `<div class="selection">${icon('check',19)}<div><strong>${escape(selectedClinic.name)}</strong><small>${escape(selectedClinic.address)}</small></div></div>` : '<p class="field-help">Choose a result or set a pin to continue.</p>';
}
function openPinMap() {
  const details = document.querySelector('#manual-clinic');
  const fieldset = document.querySelector('#profile-form');
  if (!details?.open || !fieldset) return;
  const c = selectedClinic ?? { name: 'Pick a spot', address: '', lat: 54.989, lon: 73.366 };
  mountMap(document.querySelector('#pin-map'), { clinic: c, onPick: ({ lat, lon }) => {
    fieldset.elements.latitude.value = lat.toFixed(6);
    fieldset.elements.longitude.value = lon.toFixed(6);
  } });
}
const leaveFields = [['travelMinutes','Travel time'], ['snowMinutes','Extra time for snow'], ['checkInMinutes','Check-in time']];
const afterFields = [['discussed','What we discussed'], ['tasks','What I need to do'], ['unclear','What is still unclear']];

function leaveText(visit, zone, preferences) {
  const times = departureTimes(visit, zone, preferences);
  if (!times.length) return 'This visit time does not exist in the clinic time zone. Change the visit time to plan your trip.';
  const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...(times.length > 1 ? { timeZoneName: 'shortOffset' } : {}) });
  const labels = times.map(({departure}) => {
    const day = todayIn(zone, departure);
    return `${day === visit.date ? '' : `${dayLabel(day)} at `}${formatter.format(departure)}`;
  });
  return times.length === 1 ? `Leave by ${labels[0]}` : `The clocks change that day. Leave by ${labels[0]} for the first visit time or ${labels[1]} for the second. Check which time the clinic gave you.`;
}

function packingCard(state, visit) {
  const clinic = state.profile.clinic;
  const items = getPackingItems(state, clinic);
  const checked = new Set(checkedPackingItems(visit, clinic));
  return `<section class="card packing-card" aria-labelledby="packing-title">
    <div class="packing-heading"><div><h2 id="packing-title">Before you leave</h2><p class="field-help">This list stays with this clinic. Each new visit starts with no boxes checked.</p></div>${action('edit-packing','Edit packing list','book')}</div>
    ${items.length ? `<ul class="packing-items">${items.map(({ id, label }) => `<li><label class="check-label"><input type="checkbox" data-packed="${escape(id)}" ${checked.has(id) ? 'checked' : ''}> ${escape(label)}</label></li>`).join('')}</ul><p class="field-help" id="packing-progress" role="status" aria-atomic="true">${items.filter(item => checked.has(item.id)).length} of ${items.length} packed</p>` : '<p class="field-help">No items yet. Edit your list to add what you bring.</p>'}
  </section>`;
}

function visitCard(s) {
  const v = nextVisit(s);
  const clinic = s.profile.clinic;
  const today = localDay();
  const isToday = v?.date === today;
  const past = v && v.date < today;
  if (!v) return `<section class="visit-hero">${winterArt}<div><span class="hero-tag">${icon('calendar',15)} VISIT PLANNER</span><h2>Plan your next visit.</h2><p>Add the date and time when you know them.</p>${action('schedule','Plan a visit','plus','button-light')}</div></section>`;
  return `<section class="visit-hero">${winterArt}<div><span class="hero-tag">${icon(isToday ? 'clock' : 'calendar',15)} ${isToday ? 'TODAY’S REMINDER' : past ? 'PAST VISIT' : 'UPCOMING VISIT'}</span><h2>${isToday ? 'Your visit is today.' : past ? 'Did you have your visit?' : 'Your next visit.'}</h2><p class="visit-time">${escape(dayLabel(v.date))}<span>·</span>${clockLabel(v.time)}</p><p class="visit-location">${icon('map',17)} ${escape(clinic.name)} <span class="visit-zone">${escape(clinic.timezone)}</span></p><div class="actions">${jump('summary','What to tell my doctor','file','button-light')}${jump('map','Find the door','map','button-glass')}</div></div></section>`;
}
function home(s) {
  const v = nextVisit(s);
  const done = s.visits.filter(x => x.status === 'done').slice().reverse();
  return `${top('YOUR WINTER VISIT', `Hi, ${escape(s.profile.name)}.`, 'A little planning can make your next visit easier.', action('quick-note','Quick note','plus','button-primary'))}${visitCard(s)}
  ${v ? `<div class="visit-tools">${action('leave-by',v.leaveBy ? 'Edit travel times' : 'Plan when to leave','clock','button-secondary')}${action('calendar','Add to calendar','calendar','button-secondary')}${action('schedule','Change visit time','clock','button-text')}${action('finish','Finish visit','check','button-secondary')}</div>${v.leaveBy ? `<p class="leave-result">${icon('clock',19)} <strong>${escape(leaveText(v,s.profile.clinic.timezone,v.leaveBy))}</strong><span>Clinic time</span></p>` : ''}${packingCard(s,v)}` : ''}
  <section class="dashboard-grid"><article class="card dash-card"><span class="feature-icon">${icon('book')}</span><p class="eyebrow">YOUR DIARY</p><h2>${escape(count(s.notes.length,'note'))}</h2><p>Keep track of any problems or questions.</p>${jump('diary','Open diary','arrow','button-text')}</article><article class="card dash-card"><span class="feature-icon mint">${icon('file')}</span><p class="eyebrow">VISIT PREP</p><h2>Talk to your doctor</h2><p>Check your notes before you go.</p>${jump('summary','Open visit notes','arrow','button-text')}</article><article class="card dash-card"><span class="feature-icon blue">${icon('map')}</span><p class="eyebrow">YOUR CLINIC</p><h2>Find your way</h2><p>See the clinic and look for the right door.</p>${jump('map','Open map','arrow','button-text')}</article></section>
  ${done.length ? `<section class="card history"><h2>Past visits</h2><ul>${done.map(historyEntry).join('')}</ul></section>` : ''}`;
}
function historyEntry(visit) {
  const visitDate = `${dayLabel(visit.date)} · ${clockLabel(visit.time)}`;
  const entries = afterFields.filter(([key]) => visit.postVisitNote?.[key]?.trim());
  return `<li class="visit-history-item"><details><summary><span>${escape(visitDate)}</span><span class="badge">Finished</span></summary><div class="visit-history-notes"><p class="eyebrow">YOUR NOTES AFTER THIS VISIT</p>${entries.length ? `<dl>${entries.map(([key,label]) => `<dt>${label}</dt><dd>${escape(visit.postVisitNote[key])}</dd>`).join('')}</dl>` : '<p>No notes saved for this visit.</p>'}<button type="button" class="button button-secondary" data-edit-visit="${escape(visit.id)}">${entries.length ? 'Edit visit notes' : 'Add visit notes'}</button></div></details></li>`;
}
function diary(s) {
  return `${top('BETWEEN VISITS','Your diary','Write about cold, travel, or anything you want to tell your doctor.',`<div class="actions">${action('quick-note','Quick note','plus','button-primary')}${action('add-note','Full note','book')}</div>`)}
  <section class="diary-list" aria-label="Diary notes">${s.notes.length ? [...s.notes].sort((a,b) => b.date.localeCompare(a.date)).map(n => `<article class="card diary-card"><div class="diary-meta"><span class="badge">${escape(n.category || 'Note')}</span><time datetime="${escape(n.date)}">${escape(dayLabel(n.date))}</time></div><p class="note-text">${escape(n.text)}</p>${n.question ? `<p class="note-question"><strong>Ask my doctor:</strong> ${escape(n.question)}</p>` : ''}<div class="note-actions"><label class="check-label"><input type="checkbox" data-discuss="${escape(n.id)}" ${n.discuss ? 'checked' : ''}> Discuss at my visit</label><div><button type="button" class="text-button" data-edit="${escape(n.id)}">Edit</button><button type="button" class="text-button danger-text" data-delete="${escape(n.id)}">Delete</button></div></div></article>`).join('') : noData('book','No notes yet. Add the first thing you want to remember.')}</section>`;
}
const selectedSummaryIds = new Set();
const summaryGroups = [['timeline','What happened'],['patterns','Repeated observations'],['questions','Questions to ask']];
const draftLimit = 6;

function draftView({result,notes,ai}) {
  return `<section class="card summary-card summary-result" aria-labelledby="summary-result-title">
    <p class="eyebrow">${ai ? 'AI DRAFT · CHECK BEFORE SHARING' : 'MADE ON THIS DEVICE'}</p><h2 id="summary-result-title" tabindex="-1">Your visit draft</h2>
    ${ai ? '<p class="field-help">AI may make mistakes. Check this draft against your notes. It is not medical advice.</p>' : ''}
    <h3>In short</h3><p>${escape(result.overview)}</p>
    ${summaryGroups.map(([key,title]) => result[key].length ? `<h3>${title}</h3><ul>${result[key].map(row => `<li>${escape(row.text)} ${row.noteIds.map(ref => `<button type="button" class="source-link no-print" data-source="${escape(ref)}">Note ${escape(ref.slice(1))}</button>`).join(' ')}</li>`).join('')}</ul>` : '').join('')}
    <details class="no-print" id="draft-sources"><summary>${ai ? 'Text sent to the AI provider' : 'Notes used in this draft'}</summary><ol class="source-notes">${notes.map(n => `<li id="source-${n.ref}" tabindex="-1"><strong>Note ${n.ref.slice(1)}</strong><p>${escape(n.text)}</p>${n.question ? `<p><strong>Question:</strong> ${escape(n.question)}</p>` : ''}</li>`).join('')}</ol></details>
    <div class="actions no-print">${ai ? action('edit-summary','Edit draft','file') : ''}${action('print','Print draft','print')}</div>
  </section>`;
}

function summary(s) {
  const notes = visitNotes(s);
  const picked = notes.filter(n => selectedSummaryIds.has(n.id)).length;
  const provider = config.personalAI?.provider;
  return `${top('READY FOR YOUR VISIT','What to tell your doctor','Choose the notes you want to talk about.')}
  <section class="card summary-card summary-picker no-print"><h2>Choose up to six notes</h2><p class="field-help">You can prepare a draft on this device. AI only gets the text you review and choose to send.</p>
  ${notes.length ? `<ul class="summary-pick-list">${notes.map(n => `<li><label class="check-label"><input type="checkbox" data-summary-note="${escape(n.id)}" ${selectedSummaryIds.has(n.id) ? 'checked' : ''} ${summaryRequest ? 'disabled' : ''}><span><strong>${escape(dayLabel(n.date))}</strong><span class="summary-pick-text">${escape(n.text)}</span>${n.question ? `<small>Question: ${escape(n.question)}</small>` : ''}</span></label></li>`).join('')}</ul>` : noData('book','No notes for this visit yet. Add one in your diary.')}
  <p id="summary-selection" class="field-help" role="status" aria-atomic="true">${picked} of ${draftLimit} notes selected</p>
  <div class="actions">${summaryRequest ? '<p role="status">Making your AI draft…</p>' : `${action('local-summary','Prepare on this device','file','button-primary')}${action('review-ai','Review and send to AI','spark')}`}</div>
  <p class="field-help" id="ai-provider-status">${provider ? `AI provider: ${escape(provider)}` : 'AI is off. Set up an AI provider on this computer. The local draft still works.'}</p>
  <p id="summary-error" class="error" role="alert" ${aiError ? '' : 'hidden'}>${escape(aiError)}</p></section>
  ${summaryDraft ? draftView(summaryDraft) : ''}`;
}
function mapPage(s) {
  return `${top('THE LAST FEW STEPS','Find the clinic door','Check where to get off and where to go next.', jump('setup','Change clinic','map'))}<section class="card map-card"><div class="map-title"><span class="feature-icon">${icon('map',22)}</span><div><h2>${escape(s.profile.clinic.name)}</h2><p>${escape(s.profile.clinic.address)}</p></div></div><div id="clinic-map"></div></section>`;
}
function settings() {
  return `${top('YOUR DATA','Settings','Manage your local profile and keep a copy of your diary.')}
  <section class="card settings-card"><h2>Profile and clinic</h2><p>Edit your name, clinic or clinic time zone.</p>${jump('setup','Edit profile','gear')}</section>
  <section class="card settings-card"><h2>Back up your data</h2><p>Save your profile, visits and notes in one file. You can open it on another device.</p><div class="actions">${action('download','Download backup','download','button-primary')}${action('restore','Restore from file','upload')}</div></section>`;
}
function render() {
  const route = location.hash.slice(1);
  const s = data();
  const page = ['home','setup','diary','summary','map','settings'].includes(route) && (s?.profile || route === 'setup') ? route : 'home';
  if (page !== currentPage && page === 'setup') { selectedClinic = personal.profile?.clinic ?? null; searchResults = []; }
  restartMap();
  nav.hidden = !s?.profile;
  nav.innerHTML = [['home','Home','calendar'],['diary','Diary','book'],['summary','Visit notes','file'],['map','Map','map'],['settings','Settings','gear']].map(([target,label,key]) => `<a href="#${target}" ${page === target ? 'aria-current="page"' : ''}>${icon(key,17)}${label}</a>`).join('');
  const body = page === 'setup' ? setup() : !s?.profile ? welcome() : ({ home, diary, summary, map: mapPage, settings })[page](s);
  main.innerHTML = `${storageWarning ? `<p class="error storage-warning" role="alert">${escape(storageWarning)}</p>` : ''}${body}`;
  currentPage = page;
  if (page === 'setup') { renderClinicChoice(); document.querySelector('#manual-clinic').addEventListener('toggle', openPinMap); }
  if (page === 'map') {
    const clinic = s.profile.clinic;
    const key = clinicKey(clinic);
    const sameClinic = () => currentPage === 'map' && personal === s && personal.profile && clinicKey(personal.profile.clinic) === key;
    mountMap(document.querySelector('#clinic-map'), {
      clinic, plannerFactory: mountRoutePlanner,
      getSavedEntrance: () => getSavedEntrance(personal, clinic),
      onSavedEntranceChange(entrance) {
        if (!sameClinic()) return false;
        setSavedEntrance(personal, clinic, entrance);
        save();
      },
      getMeetingPoint: () => getMeetingPoint(s,clinic),
      getMeetingTime: () => nextVisit(s)?.time ?? '',
      onMeetingPointChange(point) {
        if (!sameClinic()) return false;
        const previous = personal.meetingPoints;
        setMeetingPoint(personal,clinic,point);
        if (save()) return true;
        personal.meetingPoints = previous;
        return false;
      }
    });
  }
}

function modal(title, content, eventHandler) {
  dialog.innerHTML = `<div class="dialog-top"><h2 id="dialog-title">${title}</h2><button class="icon-button" type="button" data-action="close-dialog" aria-label="Close">${icon('close')}</button></div>${content}`;
  dialog.onsubmit = eventHandler ?? null;
  if (!dialog.open) dialog.showModal();
}
function confirm(title, message, label, callback, danger = false) {
  modal(title, `<p>${message}</p><form><div class="actions"><button type="submit" class="button ${danger ? 'button-danger' : 'button-primary'}">${label}</button>${action('close-dialog','Cancel',null)}</div></form>`, e => { e.preventDefault(); dialog.close(); callback(); });
}
function closeAndRefresh(message, targetSelector) {
  dialog.close();
  render();
  if (targetSelector) main.querySelector(targetSelector)?.focus({ preventScroll: true });
  say(message);
}

function editLeaveBy() {
  const s = data(), visit = nextVisit(s);
  if (!visit) return;
  const zone = s.profile.clinic.timezone;
  const attrs = 'type="number" inputmode="numeric" required min="0" max="1440" step="1"';
  const old = visit.leaveBy;
  modal('Plan when to leave', `<p>Enter your own times in minutes. Use 0 if you do not need extra time.</p><form>${leaveFields.map(([key,label]) => field(key, `${label} (minutes)`,attrs,old?.[key] ?? (key === 'travelMinutes' ? '' : 0))).join('')}<p id="leave-preview" class="leave-result" role="status" aria-atomic="true">${old ? escape(leaveText(visit,zone,old)) : 'Enter your times to see when to leave.'}</p><div class="actions"><button type="submit" class="button button-primary">Save travel times</button>${action('close-dialog','Cancel',null)}</div></form>`, e => {
    e.preventDefault();
    const preferences = readTimes(e.target);
    if (!preferences) return;
    visit.leaveBy = preferences;
    save();
    closeAndRefresh('Travel times saved.', '[data-action="leave-by"]');
  });
  function readTimes(form) {
    const values = new FormData(form);
    if (leaveFields.some(([key]) => values.get(key) === '')) return null;
    try { return normalizeLeaveBy(Object.fromEntries(leaveFields.map(([key]) => [key, Number(values.get(key))]))); }
    catch { return null; }
  }
  const form = dialog.querySelector('form');
  const preview = dialog.querySelector('#leave-preview');
  function showPreview() {
    const times = readTimes(form);
    preview.textContent = times ? leaveText(visit,zone,times) : 'Enter whole minutes from 0 to 1440.';
  }
  form.addEventListener('change', showPreview);
  form.addEventListener('input', () => {
    if (!readTimes(form) && preview.textContent !== 'Enter whole minutes from 0 to 1440.') showPreview();
  });
}

function editPacking() {
  const s = data(), visit = nextVisit(s);
  if (!visit) return;
  const clinic = s.profile.clinic;
  const items = getPackingItems(s,clinic);
  modal('Edit packing list', `<p>This list is for this clinic. Remove a row to take it off future visits.</p><form><div class="packing-editor"></div><button type="button" class="button button-secondary" data-add-packing>${icon('plus',17)}Add an item</button><p id="packing-error" class="error" role="alert" hidden></p><div class="actions"><button type="submit" class="button button-primary">Save packing list</button>${action('close-dialog','Cancel',null)}</div></form>`, e => {
    e.preventDefault();
    const rows = [...e.target.querySelectorAll('[data-packing-row]')];
    const list = [];
    for (const row of rows) {
      const input = row.querySelector('input');
      const label = input.value.trim();
      if (!label || /[\p{Cc}\p{Cs}]/u.test(label)) {
        showError('packing-error','Write a name for each item or remove the empty row.');
        input.setAttribute('aria-invalid','true');
        input.focus();
        return;
      }
      list.push({id:row.dataset.packingRow,label});
    }
    try { setPackingItems(s,clinic,list); }
    catch { showError('packing-error','Could not save this list. Use up to 30 items with short names.'); return; }
    save();
    closeAndRefresh('Packing list saved.', '[data-action="edit-packing"]');
  });
  const rows = dialog.querySelector('.packing-editor');
  const add = dialog.querySelector('[data-add-packing]');
  function reflectRows() {
    add.disabled = rows.children.length >= 30;
    [...rows.children].forEach((row,index) => {
      row.querySelector('.packing-item-label').textContent = `Item ${index + 1}`;
      row.querySelector('button').setAttribute('aria-label', `Remove item ${index + 1}`);
    });
  }
  function addRow(item, focus = false) {
    const row = document.createElement('div');
    row.className = 'packing-editor-row';
    row.dataset.packingRow = item.id;
    row.innerHTML = `<label class="field"><span class="packing-item-label">Item</span><input type="text" maxlength="100" aria-describedby="packing-error" value="${escape(item.label)}"></label><button class="button button-secondary" type="button">Remove</button>`;
    const input = row.querySelector('input');
    input.addEventListener('input', () => {
      input.removeAttribute('aria-invalid');
      if (!rows.querySelector('[aria-invalid="true"]')) showError('packing-error','');
    });
    row.querySelector('button').addEventListener('click', () => {
      const next = row.nextElementSibling ?? row.previousElementSibling;
      row.remove();
      reflectRows();
      if (!rows.querySelector('[aria-invalid="true"]')) showError('packing-error','');
      (next?.querySelector('input') ?? add).focus();
    });
    rows.append(row);
    reflectRows();
    if (focus) input.focus();
  }
  items.forEach(item => addRow(item));
  add.addEventListener('click', () => { if (rows.children.length < 30) addRow({id:newId(),label:''},true); });
}

function afterVisitFields(note) {
  return `<fieldset class="after-visit-fields"><legend>Your notes after this visit</legend><p class="field-help">Optional. Use your own words. These notes stay on this device.</p>${afterFields.map(([key,label]) => `<label class="field"><span>${label}</span><textarea name="${key}" maxlength="1500" rows="2">${escape(note?.[key])}</textarea></label>`).join('')}</fieldset>`;
}
function readAfterVisit(form) {
  return normalizePostVisitNote(Object.fromEntries(afterFields.map(([key]) => [key, form.get(key)])));
}
function editAfterVisit(visit) {
  if (visit?.status !== 'done') return;
  modal('Edit visit notes', `<form>${afterVisitFields(visit.postVisitNote)}<p id="after-visit-error" class="error" role="alert" hidden></p><div class="actions"><button type="submit" class="button button-primary">Save visit notes</button>${action('close-dialog','Cancel',null)}</div></form>`, e => {
    e.preventDefault();
    try { visit.postVisitNote = readAfterVisit(new FormData(e.target)); }
    catch { showError('after-visit-error','Keep each note to 1500 characters or fewer.'); return; }
    save();
    dialog.close();
    render();
    const button = main.querySelector(`[data-edit-visit="${visit.id}"]`);
    if (button) { button.closest('details').open = true; button.focus({preventScroll:true}); }
    say('Visit notes saved.');
  });
}
function schedule(finish = false) {
  const s = data(), visit = nextVisit(s);
  if (finish && !visit) return;
  modal(finish ? 'Finish this visit' : visit ? 'Change the visit time' : 'Plan your next visit', `<p>${finish ? 'Keep this visit in your history. Add the next time now or later.' : 'Use the local time at your clinic.'}</p><form>${finish ? `${afterVisitFields(visit.postVisitNote)}<h3>Next visit (optional)</h3>` : ''}<div class="field-grid">${field('date','Visit date',`type="date" ${finish ? '' : 'required'}`,finish ? '' : visit?.date || localDay())}${field('time','Visit time',`type="time" ${finish ? '' : 'required'}`,finish ? '' : visit?.time || '14:30')}</div><p id="schedule-error" class="error" hidden role="alert"></p><div class="actions"><button type="submit" class="button button-primary">${finish ? 'Finish visit' : 'Save visit'}</button>${action('close-dialog','Cancel',null)}</div></form>`, e => {
    e.preventDefault();
    const form = new FormData(e.target), date = form.get('date'), time = form.get('time');
    if (Boolean(date) !== Boolean(time)) { showError('schedule-error','Enter a date and a time, or leave both blank.'); return; }
    if (finish && date && date < localDay()) { showError('schedule-error','Choose today or a later date for the next visit.'); return; }
    if (finish) {
      try { visit.postVisitNote = readAfterVisit(form); }
      catch { showError('schedule-error','Keep each note to 1500 characters or fewer.'); return; }
      const included = visitNotes(s);
      visit.closedNoteIds = included.map(note => note.id);
      included.forEach(note => { note.discuss = false; });
      visit.status = 'done'; visit.completedDate = localDay();
    }
    if (date && time) {
      if (!finish && visit) Object.assign(visit,{ date,time });
      else s.visits.push({ id: newId(),date,time,status:'planned',completedDate:null });
    }
    save();
    closeAndRefresh(finish ? 'Visit finished.' : 'Visit saved.', finish ? '.visit-history-item summary' : '[data-action="schedule"]');
  });
}
function editNote(note, quick = false) {
  const quickField = field('text','What happened?','required maxlength="1500" autocomplete="off" autofocus placeholder="Write one line"');
  modal(quick ? 'Quick note' : note ? 'Edit note' : 'Add a diary note', `<form>${quick ? quickField : `${field('date','Date','type="date" required',note?.date || localDay())}${field('category','Category (optional)','maxlength="50" list="categories" placeholder="Choose or write your own"',note?.category)}<datalist id="categories"><option>Cold</option><option>Travel</option><option>Other</option></datalist><label class="field"><span>What happened?</span><textarea name="text" required maxlength="1500" rows="4" placeholder="Write what you want to remember.">${escape(note?.text)}</textarea></label><label class="field"><span>What do you want to ask? (optional)</span><textarea name="question" maxlength="600" rows="2">${escape(note?.question)}</textarea></label><label class="check-label"><input name="discuss" type="checkbox" ${note?.discuss ? 'checked' : ''}> Discuss at my visit</label>`}<p id="note-error" class="error" role="alert" hidden></p><div class="actions"><button type="submit" class="button button-primary">Save note</button>${action('close-dialog','Cancel',null)}</div></form>`, e => {
    e.preventDefault();
    const f = new FormData(e.target), text = f.get('text').trim();
    if (!text) { showError('note-error','Write a short note before saving.'); return; }
    const result = quick ? {date:localDay(),category:'',text,question:'',discuss:false} : {date:f.get('date'),category:f.get('category').trim(),text,question:f.get('question').trim(),discuss:f.has('discuss')};
    clearDraft();
    if (note) Object.assign(note,result); else data().notes.push({ id:newId(),...result });
    save(); dialog.close(); say('Diary note saved.'); render();
  });
}
function showError(id, message) { const element = document.getElementById(id); if (element) { element.textContent = message; element.hidden = !message; } }
async function findClinic() {
  const query = document.querySelector('#clinic-query'), root = document.querySelector('#clinic-results');
  const q = query?.value.trim();
  if (!root) return;
  if (!q || q.length < 3) { root.textContent = 'Enter a clinic name or address.'; return; }
  root.textContent = 'Looking for clinics…';
  const button = main.querySelector('[data-action="search"]');
  button.disabled = true;
  try {
    const res = await fetch(`/api/clinics?${new URLSearchParams({ q })}`);
    if (!res.ok) throw new Error('Search is not available right now. You can set a pin instead.');
    const body = await res.json();
    if (!Array.isArray(body)) throw new Error('Search returned no addresses. You can set a pin instead.');
    if (!root.isConnected) return;
    searchResults = body;
    root.innerHTML = body.length ? `<ul class="search-results">${body.map((item,i) => `<li><button type="button" data-clinic="${i}"><strong>${escape(item.name)}</strong><small>${escape(item.address)}</small></button></li>`).join('')}</ul>` : '<p>No results. Add a city or set a pin below.</p>';
  } catch (e) { root.textContent = e.message || 'Search could not load. Try setting a pin.'; }
  finally { button.disabled = false; }
}
function setPin() {
  const f = document.querySelector('#profile-form').elements;
  if (!f.latitude.value || !f.longitude.value || !f.latitude.validity.valid || !f.longitude.validity.valid) { showError('profile-error','Enter a latitude and longitude, or choose a spot on the map.'); return; }
  selectedClinic = { name: f.clinicName.value.trim() || 'My clinic', address: 'Pin added by you', lat: +f.latitude.value, lon: +f.longitude.value };
  renderClinicChoice(); showError('profile-error',''); say('Clinic pin selected.');
}
function saveProfile(e) {
  const f = new FormData(e.target), zone = f.get('timezone').trim(), name = f.get('name').trim();
  if (!name) { showError('profile-error','Enter a name or nickname.'); return; }
  if (!selectedClinic) { showError('profile-error','Choose a clinic or add a pin.'); return; }
  if (!validTimezone(zone)) { showError('profile-error','Choose a valid time zone, such as Asia/Omsk.'); return; }
  if (!personal.profile) personal.visits.push({ id:newId(),date:f.get('date'),time:f.get('time'),status:'planned',completedDate:null });
  personal.profile = { name,clinic:{ ...selectedClinic,timezone:zone } };
  save(); say('Profile saved.'); go('home');
}
function clearDraft() {
  summaryRequest?.abort();
  summaryRequest = null;
  summaryDraft = null;
  aiError = '';
  selectedSummaryIds.clear();
}
function summarySelection() { return visitNotes(personal).filter(note => selectedSummaryIds.has(note.id)); }
function showDraft(draft) {
  summaryDraft = draft;
  aiError = '';
  render();
  document.getElementById('summary-result-title')?.focus();
}
function localSummary() {
  if (summaryRequest) return;
  const picked = summarySelection();
  if (!picked.length) { showError('summary-error','Choose at least one note first.'); return; }
  const notes = picked.map((note,i) => ({ref:`n${i+1}`,text:note.text,question:note.question}));
  showDraft({ai:false, notes, result:{
    overview:'Your selected notes, in date order. Read them before sharing.',
    timeline:picked.map((note,i) => ({text:`${dayLabel(note.date)} — ${note.text}`,noteIds:[notes[i].ref]})),
    patterns:[], questions:notes.filter(n => n.question.trim()).map(n => ({text:n.question,noteIds:[n.ref]}))
  }});
}
function reviewAI() {
  if (summaryRequest) return;
  const provider = config.personalAI?.provider;
  if (!provider) { showError('summary-error','Set up an AI provider first. No text was sent.'); return; }
  const picked = summarySelection();
  if (!picked.length) { showError('summary-error','Choose at least one note first.'); return; }
  const source = personal;
  const thirdParty = provider !== 'api.deepseek.com';
  const notice = thirdParty
    ? 'This is a third-party gateway, not the official DeepSeek API. It may store or pass on the text.'
    : 'This app cannot control how DeepSeek handles the text after you send it.';
  modal('Review text before sending', `<p><strong>${escape(provider)}</strong> will receive only the text and questions below. Remove names, addresses, and anything private. ${notice}</p>${thirdParty ? '' : '<p class="field-help"><a href="https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html" target="_blank" rel="noopener noreferrer">DeepSeek privacy policy</a></p>'}<form>${picked.map((note,i) => `<fieldset class="after-visit-fields"><legend>Note ${i+1}</legend><label class="field"><span>Text to send</span><textarea name="text-${i}" required maxlength="1500" rows="3">${escape(note.text)}</textarea></label><label class="field"><span>Question to send (optional)</span><textarea name="question-${i}" maxlength="600" rows="2">${escape(note.question)}</textarea></label></fieldset>`).join('')}<label class="check-label"><input type="checkbox" name="consent" required> I want to send this text to ${escape(provider)}.</label><p id="send-ai-error" class="error" role="alert" hidden></p><div class="actions"><button type="submit" class="button button-primary">Send to AI</button>${action('close-dialog','Cancel',null)}</div></form>`, e => {
    e.preventDefault();
    if (currentPage !== 'summary' || personal !== source || config.personalAI?.provider !== provider || summaryRequest) { dialog.close(); return; }
    const form = new FormData(e.target);
    const notes = picked.map((_,i) => ({ref:`n${i+1}`,text:form.get(`text-${i}`).replace(/\r\n?/gu,'\n'),question:form.get(`question-${i}`).replace(/\r\n?/gu,'\n')}));
    if (!form.has('consent')) return;
    if (notes.some(n => !n.text.trim() || [n.text,n.question].some(v => /[\p{Cc}\p{Cs}]/u.test(v.replace(/[\t\n]/gu,''))))) { showError('send-ai-error','Enter text for each note and remove any special control characters.'); return; }
    dialog.close();
    sendSummary(provider,notes);
  });
}
async function sendSummary(provider,notes) {
  const request = new AbortController();
  summaryRequest = request; summaryDraft = null; aiError = ''; render();
  try {
    const response = await fetch('/api/summary/personal',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({provider,consent:true,notes}),signal:request.signal});
    if (!response.ok) throw new Error('Provider request failed');
    const result = checkSummary(await response.json());
    const refs = new Set(notes.map(note => note.ref));
    if (summaryGroups.some(([key]) => result[key].some(row => !row.noteIds.length || row.noteIds.some(ref => !refs.has(ref))))) throw new Error('Invalid source references');
    if (summaryRequest !== request || currentPage !== 'summary') return;
    summaryRequest = null;
    showDraft({ai:true,notes,result});
  } catch {
    if (summaryRequest !== request) return;
    summaryRequest = null;
    aiError = 'Could not make the AI draft. The AI provider may still have received the text. Prepare a draft here, or review the text again before retrying.';
    if (currentPage === 'summary') render();
  }
}
function editSummary() {
  const draft = summaryDraft;
  if (!draft?.ai) return;
  const value = draft.result;
  modal('Edit AI draft', `<form><label class="field"><span>In short</span><textarea name="overview" maxlength="2000" required rows="3">${escape(value.overview)}</textarea></label>${summaryGroups.map(([key,label]) => value[key].map((row,i) => `<label class="field"><span>${label} · ${i+1}</span><textarea name="${key}-${i}" maxlength="650" required rows="2">${escape(row.text)}</textarea></label>`).join('')).join('')}<p id="summary-edit-error" class="error" role="alert" hidden></p><div class="actions"><button class="button button-primary" type="submit">Save draft</button>${action('close-dialog','Cancel',null)}</div></form>`, e => {
    e.preventDefault();
    if (summaryDraft !== draft) { dialog.close(); return; }
    const f = new FormData(e.target), edited = {overview:f.get('overview').trim()};
    summaryGroups.forEach(([key]) => { edited[key] = value[key].map((row,i) => ({...row,text:f.get(`${key}-${i}`).trim()})); });
    try { draft.result = checkSummary(edited); } catch { showError('summary-edit-error','Make sure every field has some text.'); return; }
    dialog.close(); showDraft(draft); say('Draft updated.');
  });
}
function downloadFile(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportCalendar() {
  const s = data(), v = nextVisit(s);
  if (!v) return;
  const zone = s.profile.clinic.timezone;
  const instants = appointmentInstants(v, zone);
  if (!instants.length) {
    modal('Check the visit time', `<p>This time is not available in the clinic’s time zone. It may fall when the clocks change.</p><div class="actions">${action('schedule','Change visit time','clock','button-primary')}${action('close-dialog','Cancel',null)}</div>`);
    return;
  }
  const zones = new Intl.DateTimeFormat('en', {timeZone:zone,timeZoneName:'shortOffset'});
  const choices = instants.length > 1 ? `<label class="field"><span>Which time did the clinic give you?</span><select name="instant">${instants.map((instant,i) => `<option value="${i}">${i === 0 ? 'First' : 'Second'} ${escape(clockLabel(v.time))} (${escape(zones.formatToParts(instant).find(p => p.type === 'timeZoneName')?.value || zone)})</option>`).join('')}</select></label>` : '';
  modal('Add to calendar', `<p>${escape(dayLabel(v.date))} · ${clockLabel(v.time)} (${escape(zone)})</p><p class="field-help">Open the downloaded file in your calendar. The event is called “Appointment” and has no clinic or diary details. If the visit changes here, update the event in your calendar too.</p><form>${choices}<label class="check-label"><input type="checkbox" name="reminder" checked> Remind me 30 minutes before</label><p class="field-help">Check the reminder after you import it. Your calendar may use its own alert settings.</p><div class="actions"><button class="button button-primary" type="submit">${icon('download',17)}Download calendar file</button>${action('close-dialog','Cancel',null)}</div></form>`, e => {
    e.preventDefault();
    const form = new FormData(e.target);
    const instant = instants[Number(form.get('instant'))] || instants[0];
    downloadFile('appointment.ics', appointmentCalendar(v, instant, {reminder:form.has('reminder')}), 'text/calendar;charset=utf-8');
    dialog.close(); say('Calendar file download started.');
  });
}
function exportBackup() {
  confirm('Download a backup','This file is not locked. Anyone with the file can read your notes and meeting points. Keep it somewhere private.','Download file',() => {
    downloadFile(`winter-visit-backup-${localDay()}.json`, JSON.stringify(data(),null,2), 'application/json');
    say('Backup download started.');
  });
}
backupInput.addEventListener('change', async () => {
  const file = backupInput.files[0]; backupInput.value = '';
  if (!file) return;
  try {
    if (file.size > 5_000_000) throw new Error('This file is too large. Choose a backup smaller than 5 MB.');
    let raw; try { raw = JSON.parse(await file.text()); } catch { throw new Error('This file is not a readable JSON backup.'); }
    const backup = validateBackup(raw);
    confirm('Restore this backup?',`This file has 1 profile, ${count(backup.visits.length,'visit')} and ${count(backup.notes.length,'note')}.${personal.profile ? ' It will replace the personal profile and notes in this browser.' : ''}`,'Restore backup',() => {
      clearDraft(); personal = backup; save(); go('home'); say('Backup restored.');
    });
  } catch (e) { modal('Could not restore',`<p role="alert">${escape(e.message)}</p>${action('close-dialog','Close',null)}`); }
});

main.addEventListener('submit', e => { if (e.target.id === 'profile-form') { e.preventDefault(); saveProfile(e); } });
main.addEventListener('keydown', e => { if (e.target.id === 'clinic-query' && e.key === 'Enter') { e.preventDefault(); findClinic(); } });
main.addEventListener('change', e => {
  const noteId = e.target.dataset.summaryNote;
  if (noteId) {
    if (e.target.checked && selectedSummaryIds.size >= draftLimit) {
      e.target.checked = false;
      showError('summary-error','Choose no more than six notes.');
      return;
    }
    if (e.target.checked) selectedSummaryIds.add(noteId);
    else selectedSummaryIds.delete(noteId);
    aiError = '';
    summaryDraft = null;
    main.querySelector('.summary-result')?.remove();
    showError('summary-error','');
    document.getElementById('summary-selection').textContent = `${selectedSummaryIds.size} of ${draftLimit} notes selected`;
  }
  if (e.target.dataset.discuss) {
    const note = data().notes.find(x => x.id === e.target.dataset.discuss);
    if (note) { note.discuss = e.target.checked; save(); say('Diary note updated.'); }
  }
  if (e.target.dataset.packed) {
    const s = data(), visit = nextVisit(s), clinic = s.profile.clinic;
    if (!visit || !clinic) return;
    const items = getPackingItems(s,clinic);
    if (!items.some(item => item.id === e.target.dataset.packed)) return;
    setPackingChecked(visit,clinic,e.target.dataset.packed,e.target.checked);
    const checked = new Set(checkedPackingItems(visit,clinic));
    document.querySelector('#packing-progress').textContent = `${items.filter(item => checked.has(item.id)).length} of ${items.length} packed`;
    save();
  }
});
const actions = {
  'close-dialog': () => dialog.close(),
  restore: () => backupInput.click(), download: exportBackup, calendar: exportCalendar,
  'set-pin': setPin, search: findClinic, schedule: () => schedule(), finish: () => schedule(true),
  'leave-by': editLeaveBy, 'edit-packing': editPacking,
  'quick-note': () => editNote(null,true), 'add-note': () => editNote(), 'local-summary': localSummary, 'review-ai': reviewAI, 'edit-summary': editSummary, print: () => window.print()
};
document.addEventListener('click', e => {
  const button = e.target.closest('button'); if (!button) return;
  const {action: kind, clinic, edit, editVisit, delete: remove, source} = button.dataset;
  if (editVisit) editAfterVisit(data().visits.find(visit => visit.id === editVisit));
  if (kind && Object.hasOwn(actions,kind)) actions[kind]();
  if (clinic != null && searchResults[Number(clinic)]) { selectedClinic = searchResults[Number(clinic)]; renderClinicChoice(); document.querySelector('#clinic-results').textContent = ''; showError('profile-error',''); say('Clinic selected.'); }
  if (edit) { const n = data().notes.find(x => x.id === edit); if (n) editNote(n); }
  if (remove) confirm('Delete this note?','You cannot get this note back unless you saved a backup.','Delete note',() => { clearDraft(); data().notes = data().notes.filter(x => x.id !== remove); save(); render(); say('Note deleted.'); },true);
  if (source) {
    const detail = document.getElementById('draft-sources');
    if (detail) detail.open = true;
    const item = document.getElementById(`source-${source}`);
    item?.focus({preventScroll:true}); item?.scrollIntoView({block:'center'}); item?.classList.add('highlight-source');
  }
});
window.addEventListener('hashchange', () => {
  if (currentPage === 'summary') { if (dialog.open) dialog.close(); clearDraft(); }
  render(); main.focus({preventScroll:true}); window.scrollTo(0,0);
});
const configReady = fetch('/api/config').then(r => r.ok ? r.json() : {}).then(value => {
  config = value;
  const status = document.querySelector('#ai-provider-status');
  if (status && config.personalAI?.provider) status.textContent = `AI provider: ${config.personalAI.provider}`;
}).catch(() => {});
render();
