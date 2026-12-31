import { buildError } from '../../errors/buildError.js';
import type { BuildError } from '../../errors/types.js';
import { secretsUsed } from './request.js';
import { CallRefused, type HttpConnection, type RefusalDetails } from './types.js';

type DirectConnection = Pick<HttpConnection, 'auth' | 'headers' | 'endpoints' | 'name'>;

/** The details of each direct endpoint that reads a secret: its name, its path and the first secret's name */
function directSecrets(connection: DirectConnection): RefusalDetails[] {
    const found: RefusalDetails[] = [];
    for (const endpoint of connection.endpoints) {
        if (endpoint.direct !== true) continue;
        const used = secretsUsed(connection, endpoint);
        if (used.length > 0) found.push({ name: endpoint.name, path: `${connection.name}/${endpoint.name}`, key: used[0] as string });
    }
    return found;
}

/**
 * Why a connection's `direct` endpoints may not be called from the browser: an endpoint whose call reads a secret (the
 * connection's key or OAuth sign-in, or a `{secret.<name>}` in a header) stays on the edge, so `direct` is refused
 * on it. Each problem names the endpoint and the first secret it reads, never the secret's value
 */
export function directProblems(connection: DirectConnection): BuildError[] {
    return directSecrets(connection).map((details) => buildError('SUI-HTTP-DIRECT-SECRET', details));
}

/** The first of `directProblems` as a refusal (`SUI-HTTP-DIRECT-SECRET`); undefined when there is none */
export function directRefusal(connection: DirectConnection): CallRefused | undefined {
    const first = directSecrets(connection)[0];
    return first === undefined ? undefined : new CallRefused('SUI-HTTP-DIRECT-SECRET', first);
}
