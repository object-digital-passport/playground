// Pre-filled pilot feedback (see feedback/TEMPLATE.md). Only the facts the page knows are filled in;
// the participant writes the rest. Contains no file names or row contents from the participant.
export function buildTestReport({ caseId, locale, result, issued, date }) {
  const items = result.items;
  const count = predicate => items.filter(predicate).length;
  return `# Pilot feedback

- Pilot ID and scenario: ${caseId === null ? 'own batch' : `ready-made case "${caseId}"`}
- Role (not personal name):
- Environment and version: Demo (simulated, no wallet, nothing written to a chain); interface language ${locale}
- Task attempted: load a batch, read the preview${issued ? ', simulate issuance' : ''}
- Expected / actual result: rows ${items.length}, repeated ${count(item => item.duplicateOf !== null)}, report fingerprint mismatches ${count(item => item.attachment.integrity === 'mismatch')}, stated expiry passed ${count(item => item.expiryAdvisory.status === 'expired')}
- Time, friction, errors and optional aggregate costs:
- Suggested improvement:
- Reproduction with synthetic data: open the Demo page, load ${caseId === null ? 'the same batch file' : `the case "${caseId}"`}${issued ? ', then Simulate issuance' : ''}

Generated ${date} (UTC). Do not add email, student ID, personal wallet links, secrets or unredacted screenshots.
`;
}
