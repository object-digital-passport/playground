const byId = id => document.getElementById(id);
const input = byId('plan');
const labels = {
  'commit-matches': 'Already issued',
  'no-commit-observed': 'No issuance observed',
  'digest-conflict': 'Operation conflicts with saved plan',
  'duplicate-excluded': 'Duplicate excluded',
};
let preview;
let savedPlan;
let verifiedReceipt;
const receiptPanel = byId('receipt-panel');
const receiptStatus = byId('receipt-status');
const receiptRow = byId('receipt-row');
const receiptExport = byId('export-receipt');

function text(tag, value) {
  const element = document.createElement(tag);
  element.textContent = value;
  return element;
}

function rowElement(row) {
  const record = document.createElement('tr');
  const fields = document.createElement('td');
  if (row.publicMint) {
    const details = document.createElement('details');
    details.append(text('summary', row.publicMint.core.title), text('code', JSON.stringify(row.publicMint)));
    fields.append(details);
  }
  const gas = row.gasEstimate ?? (row.estimateStatus === 'unavailable' ? 'Unavailable' : '—');
  const status = row.passportId ? `${labels[row.status]} · ${row.passportId}` : labels[row.status];
  record.append(text('td', row.row), text('td', status), text('td', gas), fields);
  return record;
}

input.addEventListener('change', async () => {
  const file = input.files[0];
  preview = undefined;
  savedPlan = undefined;
  verifiedReceipt = undefined;
  receiptPanel.hidden = true;
  receiptExport.hidden = true;
  receiptStatus.textContent = '';
  byId('transaction-hash').value = '';
  byId('preview').hidden = true;
  byId('error').hidden = true;
  byId('status').textContent = '';
  if (!file) return;
  input.disabled = true;
  byId('status').textContent = 'Checking the Localnet snapshot…';
  try {
    const body = await file.text();
    const response = await fetch('/v1/issuance/preview', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    byId('items').replaceChildren(...result.rows.map(rowElement));
    byId('identity').textContent = `Generation ${result.generationId} · Block ${result.snapshot.blockNumber} · Issuer ${result.issuer}`;
    preview = result;
    savedPlan = JSON.parse(body);
    const options = result.rows.filter(row => row.status !== 'duplicate-excluded').map(row => {
      const option = text('option', `Row ${row.row}`);
      option.value = row.row;
      return option;
    });
    receiptRow.replaceChildren(...options);
    receiptPanel.hidden = options.length === 0;
    byId('preview').hidden = false;
    byId('status').textContent = `Reviewed ${result.rows.length} rows.`;
  } catch (error) {
    byId('error').textContent = error.message;
    byId('error').hidden = false;
    byId('status').textContent = '';
  } finally {
    input.disabled = false;
    input.value = '';
  }
});

function download(data, filename) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

byId('export').addEventListener('click', () => {
  if (preview) download(preview, 'issuance-preview.json');
});

receiptExport.addEventListener('click', () => {
  if (verifiedReceipt) download(verifiedReceipt, 'mint-receipt.json');
});

byId('receipt-form').addEventListener('input', () => {
  verifiedReceipt = undefined;
  receiptExport.hidden = true;
  receiptStatus.textContent = '';
});

byId('receipt-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!savedPlan) return;
  verifiedReceipt = undefined;
  receiptExport.hidden = true;
  receiptStatus.textContent = 'Checking receipt…';
  input.disabled = true;
  const hashInput = byId('transaction-hash');
  const verifyButton = byId('verify-receipt');
  receiptRow.disabled = true;
  hashInput.disabled = true;
  verifyButton.disabled = true;
  try {
    const response = await fetch('/v1/issuance/receipt', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: savedPlan, row: Number(receiptRow.value), transactionHash: hashInput.value.toLowerCase() }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    verifiedReceipt = result;
    receiptStatus.textContent = `Verified passport ${result.passportId} · Block ${result.blockNumber}`;
    receiptExport.hidden = false;
  } catch (error) {
    receiptStatus.textContent = error.message;
  } finally {
    receiptRow.disabled = false;
    hashInput.disabled = false;
    verifyButton.disabled = false;
    input.disabled = false;
  }
});

const prepareForm = byId('prepare-form');
const prepareFields = byId('prepare-fields');
const prepareStatus = byId('prepare-status');
const exportPlan = byId('export-plan');
let preparedPlan;

function clearPreparedPlan() {
  preparedPlan = undefined;
  exportPlan.hidden = true;
  prepareStatus.textContent = '';
}

async function reportBase64(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 0x8000)));
  }
  return btoa(chunks.join(''));
}

prepareForm.addEventListener('change', clearPreparedPlan);
exportPlan.addEventListener('click', () => {
  if (preparedPlan) download(preparedPlan, 'issuance-plan.json');
});

prepareForm.addEventListener('submit', async event => {
  event.preventDefault();
  clearPreparedPlan();
  prepareFields.disabled = true;
  prepareStatus.textContent = 'Preparing the unsigned plan…';
  try {
    const context = byId('prepare-context').files[0];
    const batch = byId('prepare-batch').files[0];
    const report = byId('prepare-report').files[0];
    const format = batch.name.split('.').pop().toLowerCase();
    if (!['csv', 'json'].includes(format)) throw new Error('Select a .csv or .json batch file.');
    const mib = 1024 ** 2;
    if (context.size > mib || batch.size > 2 * mib || report.size > 20 * mib) {
      throw new Error('The context, batch and report limits are 1 MiB, 2 MiB and 20 MiB respectively.');
    }
    const response = await fetch('/v1/issuance/prepare', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        context: JSON.parse(await context.text()),
        format,
        batch: await batch.text(),
        report: { name: report.name, base64: await reportBase64(report) },
      }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    preparedPlan = result;
    exportPlan.hidden = false;
    prepareStatus.textContent = 'Unsigned plan ready to export.';
  } catch (error) {
    prepareStatus.textContent = error.message;
  } finally {
    prepareFields.disabled = false;
  }
});
