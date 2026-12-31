// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { EMBEDDED_REQUESTS } from './requests.js';

describe('EMBEDDED_REQUESTS', () => {
    it('should call no route', async () => {
        // Act
        const answer = EMBEDDED_REQUESTS({ method: 'GET', path: '/apps' }, new AbortController().signal);

        // Assert
        await expect(answer).rejects.toThrow('an app inside another calls no route until its host gives a request adapter');
    });
});
