import { describe, expect, it } from 'vitest';
import { createHash, createHmac, generateKeyPairSync, sign as nodeSign, verify as nodeVerify, createPublicKey } from 'node:crypto';
import { webCrypto } from '../../../dom/hardip/crypto/webCrypto.js';
import { FunctionTable, hostCatalog } from '../../functions/table.js';
import { createCrypto } from './crypto.js';
import { base64Of, base64urlOf, decodeBytes, encodeBytes, hexOf, utf8Bytes } from './encoding.js';
import { cryptoHostFunctions } from './hostFunctions.js';
import { requestPasses, timestampedSignature, urlFormText } from './signatures.js';
import type { SignatureScheme, SignedRequest } from './signatures.js';
import { CryptoError } from './types.js';
import type { CryptoJwk } from './types.js';
import { generateVapidKeys, vapidAuthorization, vapidKeysProblem } from './vapid.js';

const edge = createCrypto(webCrypto(), 'server');
const browser = createCrypto(webCrypto(), 'client');

function request(headers: Record<string, string>, body = '{"id":1}', url = 'https://edge.example/hooks/a'): SignedRequest {
    return { method: 'POST', url, headers, body: utf8Bytes(body) };
}

async function failure(run: () => unknown): Promise<string | undefined> {
    try {
        await run();
        return undefined;
    } catch (error) {
        return error instanceof CryptoError ? error.code : String(error);
    }
}

describe('encoding', () => {
    it('should write and read hex, base64 and base64url like Node', () => {
        // Arrange
        const bytes = Uint8Array.from([0, 1, 250, 251, 252, 253, 254, 255, 62, 63]);

        // Act
        const written = { hex: hexOf(bytes), base64: base64Of(bytes), base64url: base64urlOf(bytes) };

        // Assert
        expect(written).toEqual({ hex: Buffer.from(bytes).toString('hex'), base64: Buffer.from(bytes).toString('base64'), base64url: Buffer.from(bytes).toString('base64url') });
        for (const encoding of ['hex', 'base64', 'base64url'] as const) expect([...(decodeBytes(encodeBytes(bytes, encoding), encoding) ?? [])]).toEqual([...bytes]);
        expect(decodeBytes('zz', 'hex')).toBeUndefined();
        expect(decodeBytes('a+b/', 'base64url')).toBeUndefined();
    });
});

describe('createCrypto', () => {
    it('should hash and HMAC as Node does', async () => {
        // Arrange
        const data = 'héllo';

        // Act
        const hash = await edge.hash('sha256', data);
        const mac = await edge.hmac('sha512', 'key', data, 'base64');

        // Assert
        expect(hash).toBe(createHash('sha256').update(data).digest('hex'));
        expect(mac).toBe(createHmac('sha512', 'key').update(data).digest('base64'));
        expect(await edge.hmacVerify('sha256', 'key', data, createHmac('sha256', 'key').update(data).digest('hex').toUpperCase())).toBe(true);
        expect(await edge.hmacVerify('sha256', 'key', data, 'not hex')).toBe(false);
    });

    it('should refuse every key-holding operation on the browser', async () => {
        // Arrange
        const { privateKey } = await edge.generateKeyPair('ES256');

        // Act
        const refused = await Promise.all([
            failure(() => browser.hmac('sha256', 'key', 'data')),
            failure(() => browser.hmacVerify('sha256', 'key', 'data', '00')),
            failure(() => browser.sign('ES256', privateKey, 'data')),
            failure(() => browser.generateKeyPair('ES256'))
        ]);

        // Assert
        expect(refused).toEqual(Array(4).fill('SUI-LOGIC-CRYPTO-SECRET'));
        expect(await browser.hash('sha1', 'data')).toBe(createHash('sha1').update('data').digest('hex'));
        expect(browser.random(16, 'hex')).toMatch(/^[0-9a-f]{32}$/);
    });

    it('should sign with ES256 and RS256 and verify on either side', async () => {
        // Arrange
        const ec = await edge.generateKeyPair('ES256');
        const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
        const rsaPrivate = rsa.privateKey.export({ format: 'jwk' }) as CryptoJwk;
        const rsaPublic = rsa.publicKey.export({ format: 'jwk' }) as CryptoJwk;

        // Act
        const es = await edge.sign('ES256', ec.privateKey, 'message');
        const rs = await edge.sign('RS256', rsaPrivate, 'message');

        // Assert
        expect(await browser.verify('ES256', ec.publicKey, 'message', es)).toBe(true);
        expect(await browser.verify('ES256', ec.publicKey, 'other', es)).toBe(false);
        expect(await browser.verify('RS256', rsaPublic, 'message', rs)).toBe(true);
        expect(nodeVerify('sha256', Buffer.from('message'), { key: createPublicKey({ format: 'jwk', key: ec.publicKey as never }), dsaEncoding: 'ieee-p1363' }, Buffer.from(es, 'base64url'))).toBe(true);
        expect(nodeVerify('sha256', Buffer.from('message'), rsa.publicKey, Buffer.from(rs, 'base64url'))).toBe(true);
        expect(await failure(() => browser.verify('ES256', ec.privateKey, 'message', es))).toBe('SUI-LOGIC-CRYPTO-KEY');
    });

    it('should refuse algorithms, encodings and sizes outside its lists', async () => {
        // Arrange
        const refusals = [
            () => edge.hash('md5' as never, 'data'),
            () => edge.hash('sha256', 'data', 'latin1' as never),
            () => edge.random(0),
            () => edge.random(1025),
            () => edge.hmac('sha256', '', 'data')
        ];

        // Act
        const codes = await Promise.all(refusals.map((run) => failure(run)));

        // Assert
        expect(codes).toEqual(['SUI-LOGIC-CRYPTO-ALGORITHM', 'SUI-LOGIC-CRYPTO-ALGORITHM', 'SUI-LOGIC-CRYPTO-SIZE', 'SUI-LOGIC-CRYPTO-SIZE', 'SUI-LOGIC-CRYPTO-KEY']);
    });
});

describe('requestPasses', () => {
    const now = new Date('2026-12-30T12:00:00Z');
    const seconds = String(Math.floor(now.getTime() / 1000));

    it('should pass a prefixed body signature and a rotated one', async () => {
        // Arrange
        const scheme: SignatureScheme = { kind: 'hmac', header: 'X-Hub-Signature-256', algorithm: 'sha256', encoding: 'hex', prefix: 'sha256=' };
        const good = createHmac('sha256', 'secret').update('{"id":1}').digest('hex');

        // Act
        const passed = await requestPasses(edge, scheme, request({ 'x-hub-signature-256': `sha256=deadbeef, sha256=${good}` }), 'secret', now);
        const failed = await requestPasses(edge, scheme, request({ 'x-hub-signature-256': `sha256=${good}` }), 'other', now);

        // Assert
        expect(passed).toBe(true);
        expect(failed).toBe(false);
    });

    it('should pass a Stripe signature it wrote and refuse one outside the window', async () => {
        // Arrange
        const scheme: SignatureScheme = { kind: 'hmac', header: 'Stripe-Signature', algorithm: 'sha256', encoding: 'hex', signs: 'timestamp-body', pairs: { timestamp: 't', signature: 'v1' } };
        const header = await timestampedSignature(edge, 'whsec', '{"id":1}', now);

        // Act
        const fresh = await requestPasses(edge, scheme, request({ 'stripe-signature': header }), 'whsec', now);
        const late = await requestPasses(edge, scheme, request({ 'stripe-signature': header }), 'whsec', new Date(now.getTime() + 301_000));

        // Assert
        expect(header).toBe(`t=${seconds},v1=${createHmac('sha256', 'whsec').update(`${seconds}.{"id":1}`).digest('hex')}`);
        expect(fresh).toBe(true);
        expect(late).toBe(false);
    });

    it('should pass a URL-and-form signature in base64, a timestamp header and a token', async () => {
        // Arrange
        const url = 'https://edge.example/hooks/sms?x=1';
        const body = 'To=%2B1&Body=hi&From=%2B2';
        const twilio: SignatureScheme = { kind: 'hmac', header: 'X-Twilio-Signature', algorithm: 'sha1', encoding: 'base64', signs: 'url-form' };
        const slack: SignatureScheme = { kind: 'hmac', header: 'X-Slack-Signature', algorithm: 'sha256', encoding: 'hex', prefix: 'v0=', signs: 'timestamp-body', timestampHeader: 'X-Slack-Request-Timestamp', base: 'v0:{timestamp}:{body}' };
        const twilioSignature = createHmac('sha1', 'tw').update(`${url}Body` + 'hi' + 'From+2To+1').digest('base64');
        const slackSignature = createHmac('sha256', 'sl').update(`v0:${seconds}:${body}`).digest('hex');

        // Act
        const results = await Promise.all([
            requestPasses(edge, twilio, request({ 'x-twilio-signature': twilioSignature }, body, url), 'tw', now),
            requestPasses(edge, slack, request({ 'x-slack-signature': `v0=${slackSignature}`, 'x-slack-request-timestamp': seconds }, body), 'sl', now),
            requestPasses(edge, { kind: 'token', header: 'X-Token' }, request({ 'x-token': 'abc' }), 'abc', now),
            requestPasses(edge, { kind: 'token', header: 'X-Token' }, request({ 'x-token': 'abd' }), 'abc', now)
        ]);

        // Assert
        expect(urlFormText(url, utf8Bytes(body))).toBe(`${url}Bodyhi` + 'From+2To+1');
        expect(results).toEqual([true, true, true, false]);
    });
});

describe('vapidAuthorization', () => {
    it('should sign a VAPID JWT a push service can verify with the public key', async () => {
        // Arrange
        const keys = { ...(await generateVapidKeys(edge)), subject: 'mailto:ops@example.com' };
        const now = Date.parse('2026-12-30T12:00:00Z');

        // Act
        const header = await vapidAuthorization(edge, 'https://fcm.googleapis.com/fcm/send/abc', keys, now);

        // Assert
        const [, jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(header) ?? [];
        const [head, claims, signature] = (jwt ?? '').split('.');
        expect(k).toBe(keys.publicKey);
        expect(JSON.parse(Buffer.from(claims ?? '', 'base64url').toString())).toEqual({ aud: 'https://fcm.googleapis.com', exp: now / 1000 + 12 * 3600, sub: 'mailto:ops@example.com' });
        const point = Buffer.from(keys.publicKey, 'base64url');
        const publicKey = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') } });
        expect(nodeVerify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature ?? '', 'base64url'))).toBe(true);
        expect(vapidKeysProblem({ ...keys, subject: 'ops@example.com' })).toBe('the subject is not a mailto: or https: address');
        expect(await failure(() => vapidAuthorization(browser, 'https://fcm.googleapis.com/x', keys, now))).toBe('SUI-LOGIC-CRYPTO-SECRET');
    });

    it('should take the keys Node made for the edge so far', async () => {
        // Arrange
        const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
        const jwk = privateKey.export({ format: 'jwk' });
        const keys = { publicKey: Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x as string, 'base64url'), Buffer.from(jwk.y as string, 'base64url')]).toString('base64url'), privateKey: jwk.d as string, subject: 'https://example.com' };

        // Act
        const header = await vapidAuthorization(edge, 'https://web.push.apple.com/x', keys);

        // Assert
        const jwt = header.slice('vapid t='.length, header.indexOf(','));
        const [head, claims, signature] = jwt.split('.');
        expect(nodeSign('sha256', Buffer.from('x'), privateKey)).toBeInstanceOf(Buffer);
        expect(nodeVerify('sha256', Buffer.from(`${head}.${claims}`), { key: createPublicKey(privateKey), dsaEncoding: 'ieee-p1363' }, Buffer.from(signature ?? '', 'base64url'))).toBe(true);
    });
});

describe('cryptoHostFunctions', () => {
    it('should run hash, verify and random on the browser and keep HMAC and signing to the server', async () => {
        // Arrange
        const client = new FunctionTable([hostCatalog(cryptoHostFunctions(browser))], 'client');
        const server = new FunctionTable([hostCatalog(cryptoHostFunctions(edge))], 'server');
        await client.prepare(client.entries().map((entry) => entry.path));
        await server.prepare(server.entries().map((entry) => entry.path));
        const signal = new AbortController().signal;

        // Act
        const hashed = await client.effect('$.functions.host.cryptoHash')?.({ algorithm: 'sha256', data: 'abc' }, { signal });
        const mac = await server.effect('$.functions.host.cryptoHmac')?.({ algorithm: 'sha256', secret: 'k', data: 'abc', encoding: 'base64url' }, { signal });

        // Assert
        expect(client.entries().map((entry) => entry.path)).toEqual(['$.functions.host.cryptoHash', '$.functions.host.cryptoRandom', '$.functions.host.cryptoVerify']);
        expect(server.entries()).toHaveLength(6);
        expect(hashed).toEqual({ value: createHash('sha256').update('abc').digest('hex') });
        expect(mac).toEqual({ value: createHmac('sha256', 'k').update('abc').digest('base64url') });
    });
});
