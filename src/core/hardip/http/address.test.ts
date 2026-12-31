import { checkUrl, isBlockedAddress, refuseRedirect } from './address.js';
import { CallRefused } from './types.js';

describe('address rules', () => {
    it('should block this machine, private, link-local and reserved addresses in IPv4 and IPv6, and an IPv4-mapped one', () => {
        // Arrange
        const blocked = ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fd00::5', '::ffff:10.0.0.1', '::ffff:7f00:1', 'not-an-address'];
        const open = ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '::ffff:8.8.8.8', '172.32.0.1'];

        // Act
        const blockedNow = blocked.filter((address) => !isBlockedAddress(address));
        const openNow = open.filter((address) => isBlockedAddress(address));

        // Assert
        expect(blockedNow).toEqual([]);
        expect(openNow).toEqual([]);
    });

    it('should take https on the public internet and refuse http, a user, a private literal and a local name', () => {
        // Arrange
        const refused = ['http://api.example.com/', 'https://user:pw@api.example.com/', 'https://10.0.0.1/', 'https://[::1]/', 'https://printer.local/', 'nope'];

        // Act
        const taken = checkUrl('https://api.example.com/v1?q=1').href;
        const passed = refused.filter((url) => {
            try {
                checkUrl(url);
                return true;
            } catch {
                return false;
            }
        });
        const loopback = checkUrl('http://127.0.0.1:8080/', { allowHttp: true, allowPrivate: true }).host;

        // Assert
        expect(taken).toBe('https://api.example.com/v1?q=1');
        expect(passed).toEqual([]);
        expect(loopback).toBe('127.0.0.1:8080');
    });

    it('should refuse with a catalog code, a message without the address, and the answer status apart', () => {
        // Arrange
        const secretish = 'https://user:hunter2@api.example.com/x';

        // Act
        const userInfo = (): URL => checkUrl(secretish);
        let redirected: unknown;
        try {
            refuseRedirect({ status: 301, contentType: '', body: '', headers: {} });
        } catch (error) {
            redirected = error;
        }

        // Assert
        expect(userInfo).toThrow(expect.objectContaining({ code: 'SUI-HTTP-ADDRESS', message: expect.not.stringContaining('hunter2') }));
        expect(redirected).toBeInstanceOf(CallRefused);
        expect((redirected as CallRefused).shown()).toEqual({ code: 'SUI-HTTP-REDIRECT', message: 'The redirect is not followed: the API answered a redirect', status: 301 });
    });
});
