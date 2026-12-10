# Wallet-free batch demo

From the repository root with Node.js 22 or newer, run:

```sh
npm start
```

Open <http://127.0.0.1:4173/>. The demo serves local assets over loopback and uses the browser's built-in SHA-256. It works without installing dependencies.

1. Select **Load sample**, or import the [CSV](../fixtures/demo-batch.csv) or [JSON](../fixtures/demo-batch.json). The preview shows two unique serials and a repeat of row 1. Identifiers remain text, including leading zeroes.
   Under **Ready-made cases** the page also offers a clean batch, an expired item and a report whose fingerprint does not match. They are listed in [scenarios.json](../fixtures/scenarios.json); add a case there and give it `sc.<id>.t` and `sc.<id>.d` strings in both languages.
2. When importing manually, select the [mock report](../fixtures/demo-report.txt) in **Evidence file**. The digest should match. Change any byte in a local copy with the same filename and select it again to see a mismatch.
3. Select **Simulate issuance**. Two rows become simulated issues and the repeated row stays excluded.
4. Select **Export simulated result**. The JSON includes the normalized batch digest, row outcomes, expected and observed evidence digests, and the flags `origin.environment: "demo"` and `origin.simulated: true`.
5. Select **Export test report** for a Markdown file pre-filled from [the feedback template](../feedback/TEMPLATE.md): case, environment, counts. Fill in the empty lines and attach it to the pilot issue. It contains no row contents or file names.

The imported filename associates an evidence file with its rows. SHA-256 compares the selected bytes with the value supplied in the batch. The claimant is attributed to the imported data. The result marks registry, finality and identity checks as unchecked and physical observations as unperformed. Keep all sample inputs synthetic.

The app loads its JavaScript, styles and sample files from the loopback server. Once the page has loaded, importing local files, checking them and exporting a result works with network access disabled. The schema for the demo import and export is independent of the protocol's passport formats.
