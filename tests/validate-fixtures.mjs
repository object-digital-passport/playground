// Local structural check of playground JSON. No dependencies: node tests/validate-fixtures.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const load = (p) => JSON.parse(readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), "utf8"));
// RegExp.test coerces arrays to strings, so require a real string first.
const is = (re, v) => typeof v === "string" && re.test(v);
const isStr = (v) => typeof v === "string" && v.trim() !== "";
const ADDR = /^0x[0-9a-fA-F]{40}$/;
const HASH = /^0x[0-9a-fA-F]{64}$/;

export function checkSample(o) {
  const e = [];
  if (o.fixture !== "synthetic-demo-only") e.push("fixture must be synthetic-demo-only");
  if (o.registered !== false) e.push("registered must be false");
  for (const k of ["title", "description", "serial"]) if (!isStr(o.object?.[k])) e.push(`object.${k} required`);
  if (!Array.isArray(o.evidence)) e.push("evidence must be an array");
  return e;
}

export function checkManifest(m) {
  const e = [];
  if (m.schemaVersion !== 1) e.push("schemaVersion must be 1");
  if (m.mainnetEnabled !== false) e.push("mainnetEnabled must be false");
  if (!Array.isArray(m.deployments)) return [...e, "deployments must be an array"];
  m.deployments.forEach((d, i) => {
    // AGENTS.md: pin protocol commit, chain ID, registry. Mainnet needs an approved pilot.
    if (!is(/^[0-9a-f]{40}$/, d.sourceCommit ?? "")) e.push(`deployments[${i}].sourceCommit must be a 40-hex commit`);
    if (!Number.isInteger(d.chainId) || d.chainId === 137) e.push(`deployments[${i}].chainId must be an integer, not Mainnet`);
    if (!is(ADDR, d.registry ?? "")) e.push(`deployments[${i}].registry must be an address`);
    // Field names follow deployments/README.md (chain ID, generation, core/satellite addresses, ABI hash, code hashes).
    // docs/ENVIRONMENTS.md: Amoy is 80002; Mainnet (137) stays disabled, so no mainnet environment is accepted.
    if (!["demo", "localnet", "amoy"].includes(d.environment)) e.push(`deployments[${i}].environment must be demo|localnet|amoy`);
    else if (d.environment === "amoy" ? d.chainId !== 80002 : d.environment === "localnet" ? d.chainId !== 31337 : [80002, 137].includes(d.chainId))
      e.push(`deployments[${i}]: environment and chainId must match (amoy=80002, localnet=31337; demo uses neither 80002 nor 137)`);
    if (!isStr(d.generation)) e.push(`deployments[${i}].generation required`);
    // README: no private keys or provider tokens, so only documented fields are allowed.
    const extra = Object.keys(d).filter((k) => !["environment", "generation", "chainId", "sourceCommit", "registry", "satellites", "abiHash", "codeHashes"].includes(k));
    if (extra.length) e.push(`deployments[${i}]: unknown fields ${extra.join(",")}`);
    const sats = d.satellites;
    const addrs = [d.registry, ...(Array.isArray(sats) ? sats : [])].map((a) => String(a).toLowerCase());
    if (!Array.isArray(sats) || !sats.length || !sats.every((a) => is(ADDR, a))) e.push(`deployments[${i}].satellites must be a non-empty address array`);
    else if (new Set(addrs).size !== addrs.length) e.push(`deployments[${i}]: registry and satellites must be distinct addresses`);
    if (!is(HASH, d.abiHash ?? "")) e.push(`deployments[${i}].abiHash must be a 32-byte hex hash`);
    // codeHashes maps each contract address (registry + every satellite) to exactly one runtime code hash.
    const ch = d.codeHashes;
    if (!ch || typeof ch !== "object" || Array.isArray(ch)) e.push(`deployments[${i}].codeHashes must be an address-to-hash object`);
    else {
      const keys = Object.keys(ch).map((k) => k.toLowerCase());
      if (keys.length !== addrs.length || !addrs.every((a) => keys.includes(a)) || !Object.values(ch).every((h) => is(HASH, h)))
        e.push(`deployments[${i}].codeHashes needs exactly one 32-byte hash for the registry and each satellite`);
    }
  });
  return e;
}

// Values come only from the proposal fixture; this checks shape and the proposal's stated invariants.
export function checkProfiles(f) {
  const e = [];
  if (f.fixture !== "synthetic-demo-only") e.push("fixture must be synthetic-demo-only");
  if (f.status !== "proposal") e.push("status must stay proposal until a maintainer decision");
  if (!is(/^[0-9a-f]{40}$/, f.source?.commit ?? "")) e.push("source.commit must be a 40-hex commit");
  const keys = Object.keys(f.prefixes ?? {});
  if (keys.join("") !== "CBPMHSD") e.push("prefixes must be exactly C,B,P,M,H,S,D");
  const caps = f.capabilities ?? {};
  for (const [name, who] of Object.entries(caps)) {
    if (!is(/^[A-Z]+$/, who) || new Set(who).size !== who.length || [...who].some((c) => !keys.includes(c)))
      e.push(`${name}: invalid prefix set "${who}"`);
  }
  const only = (name, who) => caps[name] === who || e.push(`${name} must be ${who} (proposal text)`);
  only("register-editions-and-units", "B");
  only("register-production-batches", "B");
  only("submit-onchain-concern", "PM");
  only("create-service-job", "S");
  only("create-shipment", "D");
  only("register-unique-passports", "CBPM");
  return e;
}

const clone = (o) => structuredClone(o);

// Negative self-checks: each mutation must be rejected.
function selfTest(sample, manifest, profiles) {
  const bad = [];
  const expectFail = (label, errs) => errs.length || bad.push(label);
  expectFail("registered:true", checkSample({ ...clone(sample), registered: true }));
  expectFail("mainnetEnabled:true", checkManifest({ ...clone(manifest), mainnetEnabled: true }));
  expectFail("unpinned deployment", checkManifest({ ...clone(manifest), deployments: [{ chainId: 80002 }] }));
  expectFail("mainnet chainId", checkManifest({ ...clone(manifest), deployments: [{ sourceCommit: "a".repeat(40), chainId: 137, registry: "0x" + "1".repeat(40) }] }));
  const a = "0x" + "1".repeat(40), b = "0x" + "3".repeat(40), h = "0x" + "2".repeat(64);
  const full = { environment: "localnet", generation: "0.8-exp", sourceCommit: "a".repeat(40), chainId: 31337, registry: a, satellites: [b], abiHash: h, codeHashes: { [a]: h, [b]: h } };
  if (checkManifest({ ...clone(manifest), deployments: [full] }).length) bad.push("complete deployment rejected");
  expectFail("incomplete localnet", checkManifest({ ...clone(manifest), deployments: [{ chainId: 31337, sourceCommit: full.sourceCommit, registry: a }] }));
  expectFail("chainId-only deployment", checkManifest({ ...clone(manifest), deployments: [{ chainId: 31337 }] }));
  const m = clone(profiles);
  delete m.capabilities["register-unique-passports"];
  expectFail("missing register row", checkProfiles(m));
  expectFail("amoy label on local chain", checkManifest({ ...clone(manifest), deployments: [{ ...full, environment: "amoy" }] }));
  expectFail("local label on amoy chain", checkManifest({ ...clone(manifest), deployments: [{ ...full, chainId: 80002 }] }));
  const dep = (o) => checkManifest({ ...clone(manifest), deployments: [{ ...full, ...o }] });
  expectFail("missing satellite hash", dep({ codeHashes: { [a]: h } }));
  expectFail("missing registry hash", dep({ codeHashes: { [b]: h } }));
  expectFail("extra code hash", dep({ codeHashes: { [a]: h, [b]: h, ["0x" + "4".repeat(40)]: h } }));
  expectFail("array-wrapped code hash", dep({ codeHashes: { [a]: [h], [b]: h } }));
  expectFail("nested satellite", dep({ satellites: [[b]] }));
  expectFail("array registry", dep({ registry: [a] }));
  expectFail("array abiHash", dep({ abiHash: [h] }));
  expectFail("array sourceCommit", dep({ sourceCommit: ["a".repeat(40)] }));
  expectFail("hash array", dep({ codeHashes: [h, h] }));
  expectFail("bad hash", dep({ codeHashes: { [a]: h, [b]: "0x12" } }));
  expectFail("satellite equals registry", dep({ satellites: [a], codeHashes: { [a]: h } }));
  expectFail("secret-like extra field", dep({ privateKey: "x" }));
  expectFail("localnet on wrong chain", dep({ chainId: 1 }));
  const w = clone(profiles);
  w.capabilities["register-unique-passports"] = ["CBPM"];
  expectFail("array prefix set", checkProfiles(w));
  const p = clone(profiles);
  p.status = "normative";
  expectFail("status normative", checkProfiles(p));
  const q = clone(profiles);
  q.capabilities["submit-onchain-concern"] = "CBPMHSD";
  expectFail("concern for all", checkProfiles(q));
  const r = clone(profiles);
  r.capabilities["register-unique-passports"] = "CBPMS";
  expectFail("S registers", checkProfiles(r));
  return bad;
}

const sample = load("fixtures/sample-object.json");
const manifest = load("deployments/manifest.json");
const profiles = load("fixtures/profile-capabilities-0.8-proposal.json");
const errors = [
  ...checkSample(sample).map((m) => `sample-object.json: ${m}`),
  ...checkManifest(manifest).map((m) => `manifest.json: ${m}`),
  ...checkProfiles(profiles).map((m) => `profile-capabilities-0.8-proposal.json: ${m}`),
  ...selfTest(sample, manifest, profiles).map((m) => `self-test: validator accepted bad input (${m})`),
];
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log("ok: sample-object, manifest, 0.8 profile proposal fixture");
