'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const webpush = require('../lib/web-push');

// Vector generated with the http_ece/web-push reference implementation.
const VECTOR = {
  p256dh: 'BEZkaTzNLvKS3B41Jpn5_7DYfsjpvR3PrOfr60VouvWJUB0ccE1EPUnwjOfQ5uCXnQKJxq_TDpLqxPq6VX_FUIs',
  auth: 'BLxul7ShfGixKkwRFgYn4w',
  serverPrivate: 'MoWXsgXnbKyjNwAoYYFEqpEBSypgBkUmYxm5RuTEpKM',
  salt: 'CI1-fT9prcpiBZ1GRDDPtg',
  payload: '{"title":"Codex finished","body":"test"}',
  body: '088d7e7d3f69adca62059d464430cfb60000100041044d54e599551eb134d042ae346af57ba27aa86ddc2943f3e3faa12479394ec425d6efb88cf9332eb558b4758ad6767b5cb0bf2cd9b003be9a45299228be2d444ac51940a9fe1fde3b3c14d52f9fce6d4202e487d1b3849ed32fdc30f4d3d4b946f2e099fd94f0f4bc0564fa9b0de6529d980444371647a5a1aa',
};

test('web push payload encryption matches the http_ece reference byte-for-byte', () => {
  const subscription = { keys: { p256dh: VECTOR.p256dh, auth: VECTOR.auth } };
  const body = webpush.encryptPayload(VECTOR.payload, subscription, {
    salt: VECTOR.salt,
    serverPrivateKey: VECTOR.serverPrivate,
  });
  assert.equal(body.toString('hex'), VECTOR.body);
});

test('vapid authorization carries a verifiable ES256 JWT', () => {
  const keys = webpush.generateVapidKeys();
  const endpoint = 'https://fcm.googleapis.com/fcm/send/some-endpoint';
  const authorization = webpush.vapidAuthorization(endpoint, keys, { subject: 'mailto:test@example.com' });
  const match = authorization.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.ok(match, 'vapid header format');
  assert.equal(match[2], keys.publicKey);
  const [header, claims, signature] = match[1].split('.');
  assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url')), { typ: 'JWT', alg: 'ES256' });
  const payload = JSON.parse(Buffer.from(claims, 'base64url'));
  assert.equal(payload.aud, 'https://fcm.googleapis.com');
  assert.equal(payload.sub, 'mailto:test@example.com');
  assert.ok(payload.exp > Date.now() / 1000 && payload.exp < Date.now() / 1000 + 24 * 3600);
  const publicKey = webpush.ecdhFromPrivate(keys.privateKey).getPublicKey();
  const verified = crypto.verify('sha256', Buffer.from(`${header}.${claims}`), {
    key: crypto.createPublicKey({
      key: {
        kty: 'EC', crv: 'P-256',
        x: publicKey.subarray(1, 33).toString('base64url'),
        y: publicKey.subarray(33, 65).toString('base64url'),
      },
      format: 'jwk',
    }),
    dsaEncoding: 'ieee-p1363',
  }, Buffer.from(signature, 'base64url'));
  assert.ok(verified, 'JWT signature must verify with the VAPID public key');
});

test('vapid keys and subscriptions use the standard wire format', () => {
  const keys = webpush.generateVapidKeys();
  assert.equal(Buffer.from(keys.publicKey, 'base64url').length, 65);
  assert.equal(Buffer.from(keys.privateKey, 'base64url').length, 32);
  assert.throws(() => webpush.encryptPayload('x', { keys: { p256dh: 'AAAA', auth: VECTOR.auth } }));
  assert.throws(() => webpush.encryptPayload('x', { keys: { p256dh: VECTOR.p256dh, auth: 'AAAA' } }));
});
