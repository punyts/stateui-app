import { directProblems, directRefusal } from './direct.js';
import type { HttpConnection } from './types.js';

const connection = (auth: HttpConnection['auth'], headers?: Record<string, string>): HttpConnection => ({
    name: 'weather',
    baseUrl: 'https://api.weather.example',
    auth,
    ...(headers !== undefined && { headers }),
    endpoints: [
        { name: 'now', method: 'GET', path: '/now', direct: true },
        { name: 'admin', method: 'GET', path: '/admin' }
    ]
});

describe('directProblems', () => {
    it('should take a direct endpoint that reads no secret, and refuse one under a key, an OAuth sign-in or a named secret', () => {
        // Arrange
        const open = connection({ kind: 'none' });
        const keyed = connection({ kind: 'key', in: 'header', name: 'X-Key' });
        const oauth = connection({ kind: 'oauth-client', tokenUrl: 'https://auth.example/token', clientId: 'c' });
        const named = connection({ kind: 'none' }, { 'X-Token': '{secret.token}' });

        // Act
        const problems = [open, keyed, oauth, named].map((each) => directProblems(each).map((problem) => problem.code + ' ' + problem.message));

        // Assert
        expect(problems[0]).toEqual([]);
        expect(problems[1]).toEqual(['SUI-HTTP-DIRECT-SECRET Endpoint "now" at weather/now is direct, so the browser would call it, and its call reads the secret key; secrets stay on the edge: drop direct or the secret']);
        expect(problems[2]?.[0]).toContain('reads the secret oauth');
        expect(problems[3]?.[0]).toContain('reads the secret token');
    });

    it('should give the first problem as a refusal, and none for a connection without one', () => {
        // Arrange
        const keyed = connection({ kind: 'key', in: 'header', name: 'X-Key' });

        // Act
        const refused = directRefusal(keyed);
        const open = directRefusal(connection({ kind: 'none' }));

        // Assert
        expect(refused).toMatchObject({ code: 'SUI-HTTP-DIRECT-SECRET', message: directProblems(keyed)[0]?.message });
        expect(open).toBeUndefined();
    });
});
