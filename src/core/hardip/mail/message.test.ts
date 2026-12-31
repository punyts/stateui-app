import { describe, expect, it } from 'vitest';
import { FunctionTable, hostCatalog } from '../../functions/table.js';
import { LOGIC_FUNCTION_NAMES } from '../../logicVocabulary.js';
import { MAIL_HOST_FUNCTIONS, MAX_MAIL_PARTS, base64urlDecode, base64urlEncode, mailBuild, mailRead } from './message.js';
import type { BuiltMail, MailRefusal, ReadMail } from './message.js';
import { evaluate } from '../../logic/values.js';

const PDF = btoa('%PDF-1.4 not really a pdf');

describe('mail', () => {
    it('should build a message with text, HTML and an attachment and read it back', () => {
        // Arrange
        const message = {
            from: { name: 'Ana Núñez', address: 'ana@example.com' },
            to: 'Bo <bo@example.com>, cy@example.com',
            cc: [{ name: 'Smith, Dee', address: 'dee@example.com' }],
            subject: 'Rechnung für März — bitte prüfen',
            text: 'Hallo,\nanbei die Rechnung. Grüße',
            html: '<p>Hallo, anbei die <b>Rechnung</b>.</p>',
            date: '2026-12-29T10:00:00Z',
            messageId: 'm1@example.com',
            inReplyTo: '<m0@example.com>',
            references: ['<a@example.com>', 'm0@example.com'],
            attachments: [{ name: 'Rechnung März.pdf', type: 'application/pdf', base64: PDF }]
        };

        // Act
        const built = mailBuild(message) as BuiltMail;
        const read = mailRead(built.raw) as ReadMail;
        const fromBase64 = mailRead(built.base64url) as ReadMail;

        // Assert
        expect(built.raw).toContain('multipart/mixed');
        expect(built.raw).toContain('multipart/alternative');
        expect(built.raw).toContain('Subject: =?UTF-8?B?');
        expect(built.raw.split('\r\n\r\n')[0]?.split('\r\n').every((line) => line.length <= 78)).toBe(true);
        expect(built.raw.replace(/\r\n/g, '')).not.toContain('\n');
        expect(read).toEqual({
            from: { name: 'Ana Núñez', address: 'ana@example.com' },
            to: [{ name: 'Bo', address: 'bo@example.com' }, { name: '', address: 'cy@example.com' }],
            cc: [{ name: 'Smith, Dee', address: 'dee@example.com' }],
            replyTo: [],
            subject: 'Rechnung für März — bitte prüfen',
            date: '2026-12-29T10:00:00.000Z',
            messageId: '<m1@example.com>',
            inReplyTo: '<m0@example.com>',
            references: ['<a@example.com>', '<m0@example.com>'],
            text: 'Hallo,\r\nanbei die Rechnung. Grüße',
            html: '<p>Hallo, anbei die <b>Rechnung</b>.</p>',
            attachments: [{ name: 'Rechnung März.pdf', type: 'application/pdf', size: 25, base64: PDF }]
        });
        expect(fromBase64).toEqual(read);
    });

    it('should read a message as another program writes it: Q words in Latin-1, quoted-printable and base64 parts', () => {
        // Arrange
        const raw = [
            'From: =?ISO-8859-1?Q?Ren=E9?= <rene@example.com>',
            'To: team: a@example.com, b@example.com;',
            'Subject: =?utf-8?q?Caf=C3=A9?=',
            '  =?utf-8?b?IG91dmVydA==?=',
            'Content-Type: multipart/mixed; boundary=XYZ',
            '',
            'preamble',
            '--XYZ',
            'Content-Type: text/plain; charset=iso-8859-1',
            'Content-Transfer-Encoding: quoted-printable',
            '',
            'Ouvert d=E8s 8h, une tr=',
            'es longue ligne',
            '--XYZ',
            'Content-Type: image/png',
            "Content-Disposition: attachment; filename*=UTF-8''caf%C3%A9.png",
            'Content-Transfer-Encoding: base64',
            '',
            'iVBO',
            'Rw==',
            '--XYZ--',
            ''
        ].join('\n');

        // Act
        const read = mailRead(raw) as ReadMail;

        // Assert
        expect(read.from).toEqual({ name: 'René', address: 'rene@example.com' });
        expect(read.to).toEqual([{ name: '', address: 'a@example.com' }, { name: '', address: 'b@example.com' }]);
        expect(read.subject).toBe('Café ouvert');
        expect(read.text).toBe('Ouvert dès 8h, une tres longue ligne');
        expect(read.attachments).toEqual([{ name: 'café.png', type: 'image/png', size: 4, base64: 'iVBORw==' }]);
        expect(read.date).toBeNull();
    });

    it('should refuse what is not a message without throwing, with a catalog code and no value in the reason', () => {
        // Arrange
        let nested = 'Content-Type: text/plain\r\n\r\nend';
        for (let depth = 0; depth < 12; depth++) nested = `Content-Type: multipart/mixed; boundary="b${depth}"\r\n\r\n--b${depth}\r\n${nested}\r\n--b${depth}--`;
        const many = ['From: a@example.com', 'Content-Type: multipart/mixed; boundary=z', '', ...Array.from({ length: MAX_MAIL_PARTS + 1 }, () => '--z\nContent-Type: text/plain\n\nx'), '--z--'].join('\n');

        // Act
        const refusals = [mailRead(42), mailRead(''), mailRead('just some words without any header'), mailRead(`From: a@example.com\r\n${nested}`), mailRead(many), mailRead('From: a@example.com\nContent-Type: multipart/mixed\n\nbody')] as MailRefusal[];

        // Assert
        for (const refusal of refusals) expect(refusal.code).toBe('SUI-LOGIC-MAIL-READ');
        expect(refusals.map((refusal) => refusal.reason)).toEqual([
            'the message is not a text',
            'the message is not a text',
            'the message has no header',
            'the message nests parts too deep',
            'the message has too many parts',
            'a multipart part has no boundary'
        ]);
    });

    it('should refuse to build a message with an injected header, a bad address or bad bytes', () => {
        // Arrange
        const base = { from: 'ana@example.com', to: 'bo@example.com', text: 'hi' };

        // Act
        const refusals = [
            mailBuild({ ...base, subject: 'Hi\r\nBcc: eve@example.com' }),
            mailBuild({ ...base, to: 'not an address' }),
            mailBuild({ ...base, to: [] }),
            mailBuild({ ...base, attachments: [{ name: 'a', type: 'text/plain', base64: '***' }] }),
            mailBuild({ ...base, attachments: [{ name: 'a', type: 'not a type', base64: 'aGk=' }] }),
            mailBuild('a message')
        ] as MailRefusal[];

        // Assert
        expect(refusals.map((refusal) => refusal.code)).toEqual(Array(6).fill('SUI-LOGIC-MAIL-BUILD'));
        expect(refusals.map((refusal) => refusal.reason)).toEqual([
            'subject holds a line break',
            'to holds an address that is not one',
            'the message has no recipient',
            'attachment 1 has no base64 bytes',
            'the type of attachment 1 is not a media type',
            'the message is not an object'
        ]);
    });

    it('should encode and decode base64url, and be callable from expressions and as the host\'s compute functions', () => {
        // Arrange
        const table = new FunctionTable([hostCatalog(MAIL_HOST_FUNCTIONS)], 'client');
        table.prepare(['$.functions.host.mailBuild']);

        // Act
        const encoded = base64urlEncode('Grüße ?>');
        const decoded = base64urlDecode(encoded);
        const viaExpression = evaluate("mailRead(mailBuild({ from: 'a@example.com', to: 'b@example.com', subject: 'Hi', text: 'Yo' }).raw).subject", { read: () => undefined, captures: {} });
        const computed = table.compute('$.functions.host.mailBuild')?.({ from: 'a@example.com', to: 'b@example.com', html: '<p>x</p>' }) as unknown as BuiltMail;

        // Assert
        expect(encoded).toBe('R3LDvMOfZSA_Pg');
        expect(decoded).toBe('Grüße ?>');
        expect(base64urlDecode('*')).toBeNull();
        expect(viaExpression).toBe('Hi');
        expect(computed.raw).toContain('Content-Type: text/html; charset=UTF-8');
        expect(LOGIC_FUNCTION_NAMES).toEqual(expect.arrayContaining(['mailBuild', 'mailRead', 'base64urlEncode', 'base64urlDecode']));
    });
});
