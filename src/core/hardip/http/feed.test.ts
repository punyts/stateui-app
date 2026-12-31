import { readFeed } from './feed.js';
import { readPages } from './send.js';
import type { Endpoint, HttpAnswer } from './types.js';

const json = (body: unknown, headers: Record<string, string> = {}): HttpAnswer => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body), headers });

describe('feeds and pages', () => {
    it('should read a feed from its cursor, write each page keyed by provider id, and stop when the cursor stops moving', async () => {
        // Arrange
        const endpoint: Endpoint = { name: 'orders', method: 'GET', path: '/orders', sync: { cursor: 'next', items: 'data', key: 'id', into: 'orders', map: { total: '$.amount' } } };
        const pages: Record<string, HttpAnswer> = { start: json({ data: [{ id: 1, amount: 3 }], next: 'c2' }), c2: json({ data: [{ id: 'o-2', amount: 4 }], next: 'c2' }) };
        const asked: unknown[] = [];
        const written: unknown[] = [];

        // Act
        const run = await readFeed(endpoint, 'start', async (page) => (asked.push(page.query), pages[page.query?.['cursor'] ?? ''] as HttpAnswer), async (records) => {
            written.push(records);
        });

        // Assert
        expect(asked).toEqual([{ cursor: 'start' }, { cursor: 'c2' }]);
        expect(written).toEqual([{ k1: { total: 3 } }, { 'o-2': { total: 4 } }]);
        expect(run).toEqual({ records: 2, pages: 2, cursor: 'c2' });
    });

    it('should follow a Link header on the same host and refuse a redirect or a next page on another host', async () => {
        // Arrange
        const endpoint: Endpoint = { name: 'list', method: 'GET', path: '/list', records: 'items', pages: { kind: 'link', max: 5 } };
        const linked = [json({ items: [1] }, { link: '<https://api.example/list?p=2>; rel="next"' }), json({ items: [2] })];
        const away = [json({ items: [1] }, { link: '<https://evil.example/list?p=2>; rel="next"' })];

        // Act
        const read = await readPages(endpoint, 'https://api.example', async () => linked.shift() as HttpAnswer);
        const offHost = readPages(endpoint, 'https://api.example', async () => away.shift() as HttpAnswer);
        const redirect = readPages(endpoint, 'https://api.example', async () => ({ status: 302, contentType: '', body: '', headers: { location: 'https://api.example/x' } }));

        // Assert
        expect(read).toHaveLength(2);
        await expect(offHost).rejects.toMatchObject({ code: 'SUI-HTTP-SCOPE', message: expect.stringContaining('a next page on another host') });
        await expect(redirect).rejects.toMatchObject({ code: 'SUI-HTTP-REDIRECT', status: 302 });
    });
});
