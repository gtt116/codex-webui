'use strict';

// Web Push without dependencies: RFC 8291 payload encryption (aes128gcm),
// RFC 8292 VAPID (ES256), and the push-service POST. Mirrors the
// http_ece/web-push reference implementations byte-for-byte.

const crypto = require('node:crypto');

const RS = 4096;

function hkdfExtract(salt, ikm) {
  return crypto.createHmac('sha256', salt.length ? salt : Buffer.alloc(32)).update(ikm).digest();
}

function hkdfExpand(prk, info, length) {
  const blocks = [];
  let previous = Buffer.alloc(0);
  let counter = 0;
  while (Buffer.concat(blocks).length < length) {
    counter += 1;
    const input = Buffer.concat([previous, info, Buffer.from([counter])]);
    previous = crypto.createHmac('sha256', prk).update(input).digest();
    blocks.push(previous);
  }
  return Buffer.concat(blocks).subarray(0, length);
}

function ecdhFromPrivate(privateKey) {
  const curve = crypto.createECDH('prime256v1');
  curve.setPrivateKey(Buffer.isBuffer(privateKey) ? privateKey : Buffer.from(privateKey, 'base64url'));
  return curve;
}

function generateVapidKeys() {
  const curve = crypto.createECDH('prime256v1');
  curve.generateKeys();
  let privateKey = curve.getPrivateKey();
  let publicKey = curve.getPublicKey();
  if (privateKey.length < 32) privateKey = Buffer.concat([Buffer.alloc(32 - privateKey.length), privateKey]);
  if (publicKey.length < 65) publicKey = Buffer.concat([Buffer.alloc(65 - publicKey.length), publicKey]);
  return { publicKey: publicKey.toString('base64url'), privateKey: privateKey.toString('base64url') };
}

// Returns the aes128gcm body: salt(16) || rs(4) || keyid_len(1) || server_key(65) || ciphertext.
function encryptPayload(payload, subscription, { salt, serverPrivateKey } = {}) {
  const server = serverPrivateKey ? ecdhFromPrivate(serverPrivateKey) : crypto.createECDH('prime256v1');
  if (!serverPrivateKey) server.generateKeys();
  const serverPublic = server.getPublicKey();
  const uaPublic = Buffer.from(subscription.keys.p256dh, 'base64url');
  const authSecret = Buffer.from(subscription.keys.auth, 'base64url');
  if (uaPublic.length !== 65) throw new Error('subscription p256dh key must be 65 bytes');
  if (authSecret.length < 16) throw new Error('subscription auth secret must be at least 16 bytes');
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  if (body.length > RS - 18) throw new Error('payload too large for a single aes128gcm record');

  const nonce = salt
    ? (Buffer.isBuffer(salt) ? salt : Buffer.from(salt, 'base64url'))
    : crypto.randomBytes(16);
  const ecdhSecret = server.computeSecret(uaPublic);
  const webPushInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, serverPublic]);
  const secret = hkdfExpand(hkdfExtract(authSecret, ecdhSecret), webPushInfo, 32);
  const prk = hkdfExtract(nonce, secret);
  const cek = hkdfExpand(prk, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const iv = hkdfExpand(prk, Buffer.from('Content-Encoding: nonce\0'), 12);

  const cipher = crypto.createCipheriv('aes-128-gcm', cek, iv);
  const ciphertext = Buffer.concat([
    cipher.update(body),
    cipher.update(Buffer.from([0x02])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const header = Buffer.concat([nonce, (() => {
    const ints = Buffer.alloc(5);
    ints.writeUIntBE(RS, 0, 4);
    ints.writeUIntBE(serverPublic.length, 4, 1);
    return ints;
  })(), serverPublic]);
  return Buffer.concat([header, ciphertext]);
}

function vapidAuthorization(endpoint, vapidKeys, { subject = 'mailto:admin@codex-webui.local', expiresInSeconds = 12 * 3600 } = {}) {
  const audience = new URL(endpoint).origin;
  const privateKey = ecdhFromPrivate(vapidKeys.privateKey);
  const publicKey = privateKey.getPublicKey();
  const header = Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })).toString('base64url');
  const claims = Buffer.from(JSON.stringify({
    aud: audience,
    exp: Math.floor(Date.now() / 1000) + expiresInSeconds,
    sub: subject,
  })).toString('base64url');
  const input = `${header}.${claims}`;
  // ES256 JWTs use the raw P1363 (r||s) signature, not ASN.1 DER.
  const signature = crypto.sign('sha256', Buffer.from(input), {
    key: crypto.createPrivateKey({
      key: {
        kty: 'EC', crv: 'P-256',
        x: publicKey.subarray(1, 33).toString('base64url'),
        y: publicKey.subarray(33, 65).toString('base64url'),
        d: vapidKeys.privateKey,
      },
      format: 'jwk',
    }),
    dsaEncoding: 'ieee-p1363',
  });
  return `vapid t=${input}.${signature.toString('base64url')}, k=${vapidKeys.publicKey}`;
}

async function sendWebPush(subscription, payload, vapidKeys, options = {}) {
  const body = encryptPayload(payload, subscription, options);
  const authorization = vapidAuthorization(subscription.endpoint, vapidKeys, options);
  const response = await fetch(subscription.endpoint, {
    method: 'POST',
    headers: {
      TTL: String(options.ttl ?? 3600),
      Urgency: 'normal',
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
      Authorization: authorization,
    },
    body,
  });
  return response.status;
}

module.exports = { generateVapidKeys, encryptPayload, vapidAuthorization, sendWebPush, ecdhFromPrivate };
