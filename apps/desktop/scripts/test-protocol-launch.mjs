import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  parseProtocolUrl,
  extractProtocolUrlFromArgv,
  generatePkcePair,
  normalizeTrustedServerOrigin,
  resolveTrustedServerAllowlist,
  isTrustedServerOrigin,
} from '../dist/protocolLaunch.js';

const validTxn = 'a'.repeat(64);

test('accepts valid viara-desktop://open?txn=<64-hex>', () => {
  const res = parseProtocolUrl(`viara-desktop://open?txn=${validTxn}`);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.action, 'open');
    assert.equal(res.txnId, validTxn);
  }
});

test('rejects tampered URLs with server override, token, or extra params', () => {
  assert.equal(parseProtocolUrl(`viara-desktop://open?txn=${validTxn}&server=https://evil.test`).ok, false);
  assert.equal(parseProtocolUrl(`viara-desktop://open?txn=${validTxn}&token=secret`).ok, false);
  assert.equal(parseProtocolUrl(`viara-desktop://open?txn=${validTxn}#fragment`).ok, false);
  assert.equal(parseProtocolUrl(`viara-desktop://evil?txn=${validTxn}`).ok, false);
  assert.equal(parseProtocolUrl(`https://viara.test/open?txn=${validTxn}`).ok, false);
  assert.equal(parseProtocolUrl('viara-desktop://open?txn=short').ok, false);
  assert.equal(parseProtocolUrl('viara-desktop://user:pass@open?txn=' + validTxn).ok, false);
});

test('extracts protocol URL cleanly from Windows/Linux argv', () => {
  const url = `viara-desktop://open?txn=${validTxn}`;
  assert.equal(extractProtocolUrlFromArgv(['C:\\Program Files\\VIARA.exe', '--flag', url]), url);
  assert.equal(extractProtocolUrlFromArgv(['/opt/viara/viara-desktop', '--no-sandbox']), null);
});

test('generates cryptographically valid PKCE S256 verifier/challenge pair', () => {
  const { codeVerifier, codeChallenge } = generatePkcePair();
  assert.ok(codeVerifier.length >= 43);
  const recomputed = crypto.createHash('sha256').update(codeVerifier, 'utf8').digest('base64url');
  assert.equal(codeChallenge, recomputed);
});

test('trusted server allowlist rejects plaintext non-loopback HTTP and untrusted origins', () => {
  assert.equal(normalizeTrustedServerOrigin('http://evil.example.com'), null);
  assert.equal(normalizeTrustedServerOrigin('https://user:pass@viara.test'), null);
  assert.equal(normalizeTrustedServerOrigin('https://viara.tailcdb840.ts.net:9443/path'), 'https://viara.tailcdb840.ts.net:9443');
  assert.equal(normalizeTrustedServerOrigin('http://127.0.0.1:23000'), 'http://127.0.0.1:23000');

  const allow = resolveTrustedServerAllowlist();
  assert.equal(isTrustedServerOrigin('https://viara.tailcdb840.ts.net:9443', allow), true);
  assert.equal(isTrustedServerOrigin('https://attacker.example.com', allow), false);
});
