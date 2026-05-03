import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import forge from 'node-forge';

/**
 * Builds an https.Agent loaded with the per-user .p12 client certificate.
 * Uses node-forge (pure JS) instead of the native OpenSSL binding so that
 * legacy PKCS#12 files exported from macOS Keychain (RC2-40-CBC encryption)
 * work with Node.js 18+ / OpenSSL 3.x without any re-encoding step.
 *
 * Returns undefined in development mode (NODE_ENV=development) so that
 * requests to the local mock PM API (plain HTTP) skip mTLS entirely.
 */
export function buildMtlsAgent(userEmail: string): https.Agent | undefined {
  if (process.env.NODE_ENV === 'development') {
    return undefined;
  }

  const certsPath = process.env.CERTS_PATH;
  const passphrase = process.env.CERTS_PASSPHRASE;

  if (!certsPath) throw new Error('CERTS_PATH env var is not set');
  if (!passphrase) throw new Error('CERTS_PASSPHRASE env var is not set');

  if (!/^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$/.test(userEmail) || userEmail.includes('..')) {
    throw new Error(`Invalid user email for certificate lookup: "${userEmail}"`);
  }

  const certFile = path.join(certsPath, `${userEmail}.p12`);

  if (!fs.existsSync(certFile)) {
    throw new Error(
      `Certificate not found for "${userEmail}". Expected at: ${certFile}`,
    );
  }

  const p12Buffer = fs.readFileSync(certFile);
  const p12Asn1 = forge.asn1.fromDer(
    forge.util.createBuffer(p12Buffer.toString('binary')),
  );
  const p12 = forge.pkcs12.pkcs12FromAsn1(p12Asn1, passphrase);

  const keyBags = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag });
  const certBags = p12.getBags({ bagType: forge.pki.oids.certBag });

  const keyBag = keyBags[forge.pki.oids.pkcs8ShroudedKeyBag]?.[0];
  const certBag = certBags[forge.pki.oids.certBag]?.[0];

  if (!keyBag?.key || !certBag?.cert) {
    throw new Error(
      `Could not extract key/certificate from ${certFile}. The .p12 may be malformed.`,
    );
  }

  return new https.Agent({
    key: forge.pki.privateKeyToPem(keyBag.key),
    cert: forge.pki.certificateToPem(certBag.cert),
  });
}
