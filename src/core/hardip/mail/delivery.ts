import { isMailAddress } from './address.js';
import { MAX_MAIL_BYTES, MAX_MAIL_RECIPIENTS } from './message.js';
import type { MailRefusal } from './message.js';

/** The code of a message a delivery service is not given */
export const MAIL_SEND_CODE = 'SUI-LOGIC-MAIL-SEND';

/** The most characters of a subject */
export const MAX_MAIL_SUBJECT = 998;

/**
 * One message a node sends: plain addresses, a subject, a text body and optionally an HTML one. The delivery service
 * adds the date and the message id
 */
export interface MailMessage {
    readonly from: string;
    readonly to: readonly string[];
    readonly replyTo?: readonly string[];
    readonly subject: string;
    readonly text: string;
    readonly html?: string;
}

/**
 * The mail primitive's adapter (docs/design/stateui-hard-ip-catalog.md): sends one message through the node's delivery
 * service. It throws when the service refused the message. It holds no policy: a message is checked
 * (`mailMessageProblem`) before it is given
 */
export interface MailDelivery {
    send(message: MailMessage): Promise<void>;
}

/**
 * Why a message cannot be sent, or undefined when it can: `from` one address, `to` one to `MAX_MAIL_RECIPIENTS`
 * addresses (with `replyTo`), a subject of one line, and bodies under `MAX_MAIL_BYTES`. The reason holds no value
 */
export function mailMessageProblem(message: MailMessage): MailRefusal | undefined {
    const refused = (reason: string): MailRefusal => ({ code: MAIL_SEND_CODE, reason });
    if (!isMailAddress(message.from)) return refused('from is not one address');
    if (!Array.isArray(message.to) || message.to.length === 0) return refused('to names no address');
    if (message.to.length + (message.replyTo?.length ?? 0) > MAX_MAIL_RECIPIENTS) return refused(`more than ${MAX_MAIL_RECIPIENTS} addresses`);
    if (!message.to.every(isMailAddress)) return refused('to holds an address that is not one');
    if (message.replyTo !== undefined && !message.replyTo.every(isMailAddress)) return refused('replyTo holds an address that is not one');
    if (typeof message.subject !== 'string' || /[\r\n]/.test(message.subject) || message.subject.length > MAX_MAIL_SUBJECT) return refused(`the subject is not one line of at most ${MAX_MAIL_SUBJECT} characters`);
    if (typeof message.text !== 'string') return refused('the message has no text');
    if (message.text.length + (message.html?.length ?? 0) > MAX_MAIL_BYTES) return refused('the message is too large');
    return undefined;
}

/** A delivery that keeps each message it is given, for tests and a node that sends no mail */
export function memoryDelivery(): MailDelivery & { readonly sent: MailMessage[] } {
    const sent: MailMessage[] = [];
    return {
        sent,
        async send(message) {
            sent.push(message);
        }
    };
}
