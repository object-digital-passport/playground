import { inspectBatch, prepareBatch, sha256 } from '../integrations/demo/batch.mjs';
import { ENVIRONMENTS, ENVIRONMENT_IDS, environmentAvailability } from './environments.mjs';
import { buildTestReport } from './report.mjs';
import { LOCALES, STORAGE_KEY, resolveLocale, translate } from './i18n.mjs';

const byId = id => document.getElementById(id);
const batchInput = byId('batch');
const attachmentInput = byId('attachment');
const sampleButton = byId('sample');
const issueButton = byId('issue');
const exportButton = byId('export');
const reportButton = byId('report');
const error = byId('error');
const status = byId('status');
const preview = byId('preview');
const items = byId('items');
const langSelect = byId('lang');

const fixtureRoot = new URL('../fixtures/', import.meta.url);
const localnetReview = 'http://127.0.0.1:4180/issuance';

function readStored() {
  try { return localStorage.getItem(STORAGE_KEY); } catch { return null; }
}

let locale = resolveLocale({ search: location.search, stored: readStored(), languages: navigator.languages ?? [] });
const t = (key, values) => translate(locale, key, values);

let batch = null;
let attachment = null;
let issued = false;
let statusKey = 'status.initial';
let manifest = null;
let currentCase = null;

function element(tag, value, className) {
  const node = document.createElement(tag);
  node.textContent = value;
  if (className) node.className = className;
  return node;
}

function setStatus(key) {
  statusKey = key;
  status.textContent = t(key);
}

function rowElement(item) {
  const { row, input, duplicateOf, issuance, expiryAdvisory, attachment: evidence } = item;
  const tr = document.createElement('tr');
  const serial = document.createElement('td');
  let expiryLabel = t('expiry.none');
  if (expiryAdvisory.status === 'expired') expiryLabel = t('expiry.past', { date: input.expiry });
  if (expiryAdvisory.status === 'within-stated-date') expiryLabel = t('expiry.ok', { date: input.expiry });
  serial.append(element('strong', input.serial, 'serial'),
    element('div', `${input.issuer} · ${input.lot}`, 'row-note'),
    element('div', expiryLabel, 'row-note'));

  const integrityLabel = { match: 'report.match', mismatch: 'report.mismatch', 'not-checked': 'report.none' };
  const evidenceCell = document.createElement('td');
  const details = document.createElement('details');
  details.append(element('summary', t(integrityLabel[evidence.integrity]), evidence.integrity),
    element('div', input.document),
    element('div', t('report.expected'), 'row-note'),
    element('code', evidence.expectedSha256));
  if (evidence.observedSha256) {
    details.append(element('div', t('report.observed'), 'row-note'), element('code', evidence.observedSha256));
  }
  evidenceCell.append(element('div', input.claimant), details);

  let outcome = t('out.ready');
  if (duplicateOf !== null) outcome = t('out.dup', { n: duplicateOf });
  else if (issuance === 'simulated') outcome = t('out.done');
  tr.append(element('td', row), serial, evidenceCell, element('td', outcome));
  return tr;
}

function render(busy = false) {
  sampleButton.disabled = busy;
  batchInput.disabled = busy;
  attachmentInput.disabled = busy || !batch;
  issueButton.disabled = busy || issued || !batch;
  exportButton.disabled = busy || !batch;
  reportButton.disabled = busy || !batch;
  preview.hidden = !batch;
  if (!batch) {
    items.replaceChildren();
    return;
  }

  const result = inspectBatch(batch, { attachment, issued });
  const dup = result.items.filter(item => item.duplicateOf !== null).length;
  byId('preview-heading').textContent = t(issued ? 'result.h' : 'preview.h');
  byId('summary').textContent = t('summary', {
    rows: result.items.length, unique: result.items.length - dup, dup,
    dupWord: t(dup === 1 ? 'dup.one' : 'dup.many'),
  });
  items.replaceChildren(...result.items.map(rowElement));
}

function renderEnvironments() {
  const nav = byId('environments');
  const demo = element('span', t('env.demo'), 'environment');
  demo.setAttribute('aria-current', 'page');
  if (!manifest) {
    // An unreadable or invalid manifest leaves only Demo, which writes nothing.
    nav.replaceChildren(demo);
    return;
  }
  const others = ENVIRONMENT_IDS.filter(id => id !== 'demo').map(id => {
    const { available } = environmentAvailability(id, manifest);
    const node = document.createElement(available && id === 'localnet' ? 'a' : 'span');
    node.textContent = ENVIRONMENTS[id].label;
    node.className = 'environment off';
    if (node.tagName === 'A') {
      node.href = localnetReview;
      node.title = t('env.localnetLink');
    } else {
      node.setAttribute('aria-disabled', 'true');
      node.title = available ? t('env.notHere') : t(`env.off.${id}`);
    }
    return node;
  });
  nav.replaceChildren(demo, ...others);
}

function applyLocale() {
  document.documentElement.lang = locale;
  document.title = t('title');
  for (const node of document.querySelectorAll('[data-i18n]')) node.textContent = t(node.dataset.i18n);
  langSelect.setAttribute('aria-label', t('lang.label'));
  langSelect.title = t('lang.label');
  status.textContent = t(statusKey);
  renderEnvironments();
  renderCases();
  render();
}

for (const { code, emoji, abbr, label } of LOCALES) {
  const option = element('option', `${emoji} ${abbr}`);
  option.value = code;
  option.title = label;
  langSelect.append(option);
}
langSelect.value = locale;
langSelect.addEventListener('change', () => {
  locale = langSelect.value;
  try { localStorage.setItem(STORAGE_KEY, locale); } catch { /* the choice then lasts for this visit only */ }
  applyLocale();
});

async function run(action) {
  error.hidden = true;
  render(true);
  try {
    await action();
  } catch (failure) {
    error.textContent = failure.message;
    error.hidden = false;
    setStatus('status.retry');
  } finally {
    render();
  }
}

function resetBatch() {
  currentCase = null;
  batch = null;
  attachment = null;
  attachmentInput.value = '';
  issued = false;
}

async function localFixture(name) {
  const response = await fetch(new URL(name, fixtureRoot));
  if (!response.ok) throw new Error(t('error.sample'));
  return response;
}

async function loadCase(entry, key) {
  resetBatch();
  currentCase = entry.id ?? null;
  batchInput.value = '';
  const [source, report] = await Promise.all([localFixture(entry.batch), localFixture(entry.report)]);
  const prepared = await prepareBatch(await source.text(), 'json');
  attachment = { name: entry.report, sha256: await sha256(await report.arrayBuffer()) };
  batch = prepared;
  setStatus(key);
}

let cases = [];
const caseButtons = new Map();

function renderCases() {
  for (const [id, button] of caseButtons) {
    button.replaceChildren(element('strong', t(`sc.${id}.t`)), element('span', t(`sc.${id}.d`)));
  }
}

async function loadCases() {
  try {
    cases = await (await localFixture('scenarios.json')).json();
  } catch { return; } // the sample button still works without the list
  for (const entry of cases) {
    const button = document.createElement('button');
    button.type = 'button';
    button.addEventListener('click', () => run(async () => {
      await loadCase(entry, 'status.scenario');
      for (const [id, other] of caseButtons) other.setAttribute('aria-pressed', String(id === entry.id));
    }));
    caseButtons.set(entry.id, button);
    const li = document.createElement('li');
    li.append(button);
    byId('scenarios').append(li);
  }
  renderCases();
}

sampleButton.addEventListener('click', () => run(async () => {
  await loadCase(cases[0] ?? { batch: 'demo-batch.json', report: 'demo-report.txt' }, 'status.sample');
  for (const button of caseButtons.values()) button.setAttribute('aria-pressed', 'false');
}));

batchInput.addEventListener('change', () => {
  const [file] = batchInput.files;
  if (!file) return;
  return run(async () => {
    resetBatch();
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error(t('error.batchSize'));
      const format = file.name.includes('.') ? file.name.split('.').at(-1).toLowerCase() : '';
      batch = await prepareBatch(await file.text(), format);
    } catch (failure) {
      batchInput.value = '';
      throw failure;
    }
    setStatus('status.batch');
  });
});

attachmentInput.addEventListener('change', () => {
  const [file] = attachmentInput.files;
  if (!file) return;
  return run(async () => {
    attachment = null;
    if (file.size > 20 * 1024 * 1024) {
      attachmentInput.value = '';
      throw new Error(t('error.reportSize'));
    }
    attachment = { name: file.name, sha256: await sha256(await file.arrayBuffer()) };
    setStatus('status.evidence');
  });
});

issueButton.addEventListener('click', () => {
  issued = true;
  setStatus('status.issued');
  render();
});

exportButton.addEventListener('click', () => {
  const report = inspectBatch(batch, { attachment, issued });
  const blob = new Blob([JSON.stringify(report, null, 2) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'odp-playground-simulated-result.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setStatus('status.exported');
});

reportButton.addEventListener('click', () => {
  const text = buildTestReport({ caseId: currentCase, locale, result: inspectBatch(batch, { attachment, issued }),
    issued, date: new Date().toISOString().slice(0, 10) });
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'odp-playground-test-report.md';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setStatus('status.reported');
});

applyLocale();
loadCases();
fetch(new URL('../deployments/manifest.json', import.meta.url))
  .then(response => (response.ok ? response.json() : null))
  .then(value => {
    if (value) environmentAvailability('amoy', value); // throws on an invalid manifest
    manifest = value;
  })
  .catch(() => { manifest = null; })
  .finally(renderEnvironments);
