import { inspectBatch, prepareBatch, sha256 } from '../integrations/demo/batch.mjs';
import { ENVIRONMENTS, ENVIRONMENT_IDS, environmentAvailability, provenanceLabel } from './environments.mjs';

const byId = id => document.getElementById(id);
const batchInput = byId('batch');
const attachmentInput = byId('attachment');
const sampleButton = byId('sample');
const issueButton = byId('issue');
const exportButton = byId('export');
const error = byId('error');
const status = byId('status');
const preview = byId('preview');
const items = byId('items');

const attachmentLabels = {
  match: 'SHA-256 matches',
  mismatch: 'SHA-256 mismatch',
  'not-checked': 'Evidence file missing',
};
const fixtureRoot = new URL('../fixtures/', import.meta.url);

let batch = null;
let attachment = null;
let issued = false;

function element(tag, value, className) {
  const node = document.createElement(tag);
  node.textContent = value;
  if (className) node.className = className;
  return node;
}

function rowElement(item) {
  const { row, input, duplicateOf, issuance, expiryAdvisory, attachment: evidence } = item;
  const tr = document.createElement('tr');
  const serial = document.createElement('td');
  let expiryLabel = 'Expiry not supplied';
  if (expiryAdvisory.status === 'expired') expiryLabel = `Stated expiry passed · ${input.expiry}`;
  if (expiryAdvisory.status === 'within-stated-date') expiryLabel = `Stated expiry · ${input.expiry}`;
  serial.append(element('strong', input.serial, 'serial'),
    element('div', `${input.issuer} · ${input.lot}`, 'row-note'),
    element('div', expiryLabel, 'row-note'));

  const evidenceCell = document.createElement('td');
  const details = document.createElement('details');
  details.append(element('summary', attachmentLabels[evidence.integrity], evidence.integrity),
    element('div', input.document),
    element('div', 'Expected SHA-256', 'row-note'),
    element('code', evidence.expectedSha256));
  if (evidence.observedSha256) {
    details.append(element('div', 'Observed SHA-256', 'row-note'), element('code', evidence.observedSha256));
  }
  evidenceCell.append(element('div', input.claimant), details);

  let outcome = 'Ready to simulate';
  if (duplicateOf !== null) outcome = `Duplicate of row ${duplicateOf} · excluded`;
  else if (issuance === 'simulated') outcome = 'Simulated';
  tr.append(element('td', row), serial, evidenceCell, element('td', outcome));
  return tr;
}

function render(busy = false) {
  sampleButton.disabled = busy;
  batchInput.disabled = busy;
  attachmentInput.disabled = busy || !batch;
  issueButton.disabled = busy || issued || !batch;
  exportButton.disabled = busy || !batch;
  preview.hidden = !batch;
  if (!batch) {
    items.replaceChildren();
    return;
  }

  const result = inspectBatch(batch, { attachment, issued });
  const duplicates = result.items.filter(item => item.duplicateOf !== null).length;
  const unique = result.items.length - duplicates;
  byId('preview-heading').textContent = issued ? 'Simulated result' : 'Batch preview';
  byId('summary').textContent = `${result.items.length} rows · ${unique} unique · ${duplicates} ${duplicates === 1 ? 'duplicate' : 'duplicates'}`;
  items.replaceChildren(...result.items.map(rowElement));
}

async function run(action) {
  error.hidden = true;
  render(true);
  try {
    await action();
  } catch (failure) {
    error.textContent = failure.message;
    error.hidden = false;
    status.textContent = 'Correct the input and try again.';
  } finally {
    render();
  }
}

function resetBatch() {
  batch = null;
  attachment = null;
  attachmentInput.value = '';
  issued = false;
}

async function localFixture(name) {
  const response = await fetch(new URL(name, fixtureRoot));
  if (!response.ok) throw new Error('The local sample files could not be loaded.');
  return response;
}

sampleButton.addEventListener('click', () => run(async () => {
  resetBatch();
  batchInput.value = '';
  const [source, report] = await Promise.all([localFixture('demo-batch.json'), localFixture('demo-report.txt')]);
  const prepared = await prepareBatch(await source.text(), 'json');
  attachment = { name: 'demo-report.txt', sha256: await sha256(await report.arrayBuffer()) };
  batch = prepared;
  status.textContent = 'Sample batch and mock report loaded.';
}));

batchInput.addEventListener('change', () => {
  const [file] = batchInput.files;
  if (!file) return;
  return run(async () => {
    resetBatch();
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error('Choose a batch file no larger than 2 MiB.');
      const format = file.name.includes('.') ? file.name.split('.').at(-1).toLowerCase() : '';
      batch = await prepareBatch(await file.text(), format);
    } catch (failure) {
      batchInput.value = '';
      throw failure;
    }
    status.textContent = 'Batch imported. Select its evidence file to compare SHA-256.';
  });
});

attachmentInput.addEventListener('change', () => {
  const [file] = attachmentInput.files;
  if (!file) return;
  return run(async () => {
    attachment = null;
    if (file.size > 20 * 1024 * 1024) {
      attachmentInput.value = '';
      throw new Error('Choose an evidence file no larger than 20 MiB.');
    }
    attachment = { name: file.name, sha256: await sha256(await file.arrayBuffer()) };
    status.textContent = 'Evidence check updated.';
  });
});

issueButton.addEventListener('click', () => {
  issued = true;
  status.textContent = 'Issuance simulated. Repeated rows were excluded.';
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
  status.textContent = 'Simulated result exported.';
});

// Demo is the only environment this page serves. The others are links or disabled, never silent switches.
const localnetReview = 'http://127.0.0.1:4180/issuance';

async function renderEnvironments() {
  const nav = byId('environments');
  try {
    const response = await fetch(new URL('../deployments/manifest.json', import.meta.url));
    if (!response.ok) throw new Error('manifest unavailable');
    const manifest = await response.json();
    const items = ENVIRONMENT_IDS.map(id => {
      const { label } = ENVIRONMENTS[id];
      const { available, reason } = environmentAvailability(id, manifest);
      if (id === 'demo') return element('span', provenanceLabel('demo'), 'environment');
      const node = document.createElement(available && id === 'localnet' ? 'a' : 'span');
      node.textContent = label;
      node.className = 'environment off';
      if (node.tagName === 'A') {
        node.href = localnetReview;
        node.title = 'Opens the Localnet issuance review. Requires the local Localnet server.';
      } else {
        node.setAttribute('aria-disabled', 'true');
        node.title = available ? 'Not available in this page.' : reason;
      }
      return node;
    });
    nav.replaceChildren(...items);
    items[0].setAttribute('aria-current', 'page');
  } catch {
    // An unreadable or invalid manifest leaves only Demo, which writes nothing.
    nav.replaceChildren(element('span', provenanceLabel('demo'), 'environment'));
  }
}

renderEnvironments();
