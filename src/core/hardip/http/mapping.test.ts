import { answerOf } from './answer.js';
import { checkMap, mapFromLines, mapRecord, valueAt } from './mapping.js';
import { urlOf } from './request.js';
import { nextLink, retryAfterMs, withRetry } from './send.js';
import type { HttpAnswer } from './types.js';

const answer = (status: number, body = '', headers: Record<string, string> = {}): HttpAnswer => ({ status, body, headers }) as HttpAnswer;

describe('mapping and calling', () => {
    it('should map an item by expressions, and refuse a map that does not parse', () => {
        // Arrange
        const map = mapFromLines('title = $.name\nlate = $.days > 3\n');

        // Act
        const mapped = mapRecord(map, { name: 'Ship it', days: 5 });

        // Assert
        expect(mapped).toEqual({ title: 'Ship it', late: true });
        expect(valueAt({ data: { items: [1] } }, 'data.items')).toEqual([1]);
        expect(() => checkMap({ title: '$.name +' })).toThrow();
        expect(() => mapFromLines('no equals here')).toThrow(expect.objectContaining({ code: 'SUI-HTTP-MAP' }));
    });

    it('should retry an idempotent call on 429 and 5xx, honouring Retry-After, and never a POST', async () => {
        // Arrange
        const waits: number[] = [];
        const sleep = async (ms: number): Promise<void> => {
            waits.push(ms);
        };
        const answers = [answer(429, '', { 'retry-after': '2' }), answer(503), answer(200, '{}')];
        let posts = 0;

        // Act
        const got = await withRetry('GET', async () => answers.shift() as HttpAnswer, { sleep });
        const posted = await withRetry('POST', async () => (posts++, answer(503)), { sleep });

        // Assert
        expect(got.status).toBe(200);
        expect(waits).toEqual([2000, 1000]);
        expect(posted.status).toBe(503);
        expect(posts).toBe(1);
        expect(retryAfterMs('soon')).toBeUndefined();
    });

    it('should read the next link of a Link header, and map a list answer into records', () => {
        // Act
        const next = nextLink('<https://api.example/items?page=2>; rel="next", <https://api.example/items?page=9>; rel="last"');
        const mapped = answerOf({ name: 'list', method: 'GET', path: '/', records: 'items', map: { name: '$.title' } }, [answer(200, '{"items":[{"title":"a"}]}'), answer(200, '{"items":[{"title":"b"}]}')]);
        const csv = answerOf({ name: 'csv', method: 'GET', path: '/', answer: 'csv' }, answer(200, 'name,n\nx,1\n'));

        // Assert
        expect(next).toBe('https://api.example/items?page=2');
        expect(mapped).toMatchObject({ records: [{ name: 'a' }, { name: 'b' }] });
        expect(csv).toMatchObject({ records: [{ name: 'x' }] });
    });

    it('should refuse a path param of . or .., and keep a call under the base path', () => {
        // Arrange
        const connection = { baseUrl: 'https://api.example/v1/' };
        const endpoint = { name: 'keys', method: 'GET', path: '/users/{id}/keys' } as const;

        // Act
        const fine = urlOf(connection, endpoint, { id: 'a.b' }).toString();
        const up = (): URL => urlOf(connection, endpoint, { id: '..' });
        const here = (): URL => urlOf(connection, endpoint, { id: '.' });
        const encoded = urlOf(connection, endpoint, { id: '%2e%2e' }).pathname;
        const out = (): URL => urlOf(connection, { name: 'out', method: 'GET', path: '/../admin' }, {});

        // Assert
        expect(fine).toBe('https://api.example/v1/users/a.b/keys');
        expect(up).toThrow(expect.objectContaining({ code: 'SUI-HTTP-REQUEST' }));
        expect(here).toThrow(expect.objectContaining({ code: 'SUI-HTTP-REQUEST' }));
        expect(encoded).toBe('/v1/users/%252e%252e/keys');
        expect(out).toThrow(expect.objectContaining({ code: 'SUI-HTTP-SCOPE' }));
    });
});
