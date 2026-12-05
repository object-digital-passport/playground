const byId = id => document.getElementById(id);
const input = byId('plan');
const labels = {
  'commit-matches': 'Already issued',
  'no-commit-observed': 'No issuance observed',
  'digest-conflict': 'Operation conflicts with saved plan',
  'duplicate-excluded': 'Duplicate excluded',
};
let preview;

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
  byId('preview').hidden = true;
  byId('error').hidden = true;
  byId('status').textContent = '';
  if (!file) return;
  input.disabled = true;
  byId('status').textContent = 'Checking the Localnet snapshot…';
  try {
    const response = await fetch('/v1/issuance/preview', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: await file.text(),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    byId('items').replaceChildren(...result.rows.map(rowElement));
    byId('identity').textContent = `Generation ${result.generationId} · Block ${result.snapshot.blockNumber} · Issuer ${result.issuer}`;
    preview = result;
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

byId('export').addEventListener('click', () => {
  if (!preview) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(preview, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'issuance-preview.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
