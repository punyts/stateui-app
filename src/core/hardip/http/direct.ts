import { buildError } from '../../errors/buildError.js';
import type { BuildError } from '../../errors/types.js';
import { secretsUsed } from './request.js';
import type { HttpConnection } from './types.js';

/**
 * Why a connection's `direct` endpoints may not be called from the browser: an endpoint whose call reads a secret (the
 * connection's key or OAuth sign-in, or a `{secret.<name>}` in a header) stays on the edge, so `direct` is refused
 * on it. Each problem names the endpoint and the first secret it reads, never the secret's value
 */
export function directProblems(connection: Pick<HttpConnection, 'auth' | 'headers' | 'endpoints' | 'name'>): BuildError[] {
    const problems: BuildError[] = [];
    for (const endpoint of connection.endpoints) {
        if (endpoint.direct !== true) continue;
        const used = secretsUsed(connection, endpoint);
        if (used.length > 0) problems.push(buildError('SUI-HTTP-DIRECT-SECRET', { name: endpoint.name, path: `${connection.name}/${endpoint.name}`, key: used[0] as string }));
    }
    return problems;
}
