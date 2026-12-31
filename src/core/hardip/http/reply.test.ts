import { escapeFor, renderReply, replyKeys } from './reply.js';
import type { SignedRequest } from '../crypto/signatures.js';
import type { HookReplyTemplate } from './types.js';

const form = (text: string, headers: Record<string, string> = {}): SignedRequest => ({
    method: 'POST',
    url: 'https://edge.example/hooks/h1',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: Buffer.from(text)
});

describe('hook replies', () => {
    it('should render a TwiML reply from the form and a record it read, escaped as XML', () => {
        // Arrange
        const reply: HookReplyTemplate = {
            contentType: 'application/xml',
            body: '<Response><Say>Hello {{ $.caller.name }}, you said {{ $.body.Body }}</Say></Response>',
            reads: { caller: { dataset: 'callers', key: "'c' + slice($.body.From, 1)" } }
        };
        const request = form('From=%2B15550001&Body=%3Cb%3Ehi+%26+bye%3C%2Fb%3E');

        // Act
        const keys = replyKeys(reply, request);
        const rendered = renderReply(reply, request, { caller: { name: 'Ann & "Co"' } });

        // Assert
        expect(keys).toEqual({ caller: { dataset: 'callers', key: 'c15550001' } });
        expect(rendered).toEqual({ contentType: 'application/xml', body: '<Response><Say>Hello Ann &amp; &quot;Co&quot;, you said &lt;b&gt;hi &amp; bye&lt;/b&gt;</Say></Response>' });
    });

    it('should read only the headers the reply names, and escape for JSON', () => {
        // Arrange
        const reply: HookReplyTemplate = { contentType: 'application/json', body: '{"echo":"{{ $.headers[\'x-team\'] }}","secret":"{{ $.headers.authorization }}"}', headers: ['x-team'] };

        // Act
        const rendered = renderReply(reply, form('a=1', { 'x-team': 'say "hi"', authorization: 'Bearer s' }));

        // Assert
        expect(JSON.parse(rendered.body)).toEqual({ echo: 'say "hi"', secret: '' });
        expect(escapeFor('text/plain', '<x>')).toBe('<x>');
    });
});
