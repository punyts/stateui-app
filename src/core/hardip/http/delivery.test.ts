import { createHash } from 'node:crypto';
import { bodyValue, deliveredRecords, deliveryKey } from './hook.js';

const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

const body = Buffer.from('{"id":"o1","amount":12}');

describe('hooks', () => {
    it('should map delivered records with a key expression, and key them by the delivery without one', () => {
        // Arrange
        const hook = {
            id: 'h1',
            name: 'orders',
            check: { kind: 'token', header: 'X-Token' },
            deliver: { kind: 'dataset', dataset: 'orders', records: 'items', map: { total: '$.amount * 2' }, key: "'o' + $.id" },
            secretSet: true
        };
        const unkeyed = { ...hook, deliver: { kind: 'dataset', dataset: 'orders' } };

        // Act
        const keyed = deliveredRecords(hook.deliver, '7', { items: [{ id: 1, amount: 2 }, { id: 2, amount: 5 }] });
        const plain = deliveredRecords(unkeyed.deliver, '7', { id: 1 });

        // Assert
        expect(keyed).toEqual({ o1: { total: 4 }, o2: { total: 10 } });
        expect(plain).toEqual({ d7: { id: 1 } });
    });

    it('should read a JSON, form or text body as a value', () => {
        // Act
        const json = bodyValue('application/json', Buffer.from('{"a":1}'));
        const form = bodyValue('application/x-www-form-urlencoded', Buffer.from('a=1&b=two'));
        const text = bodyValue('text/plain', Buffer.from('hello'));

        // Assert
        expect(json).toEqual({ a: 1 });
        expect(form).toEqual({ a: '1', b: 'two' });
        expect(text).toEqual({ text: 'hello' });
    });

    it('should key a request by a provider delivery id, else by the hash of its body', () => {
        // Arrange
        const other = Buffer.from('{"id":"o2"}');

        // Act
        const github = deliveryKey({ 'x-github-delivery': 'abc-1' }, body, sha256);
        const sameId = deliveryKey({ 'x-github-delivery': 'abc-1' }, other, sha256);
        const hashed = deliveryKey({}, body, sha256);
        const again = deliveryKey({ 'content-type': 'application/json' }, body, sha256);
        const differs = deliveryKey({}, other, sha256);

        // Assert
        expect(github).toBe('id:abc-1');
        expect(sameId).toBe(github);
        expect(hashed).toMatch(/^sha256:[0-9a-f]{64}$/);
        expect(again).toBe(hashed);
        expect(differs).not.toBe(hashed);
    });
});
