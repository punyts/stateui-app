/** The mail primitive's core (docs/design/stateui-hard-ip-catalog.md): building, reading and address checks, and `MailDelivery` */
export { MAIL_ADDRESS, MAX_MAIL_ADDRESS, isMailAddress, normalMailAddress } from './address.js';
export { MAIL_SEND_CODE, MAX_MAIL_SUBJECT, mailMessageProblem, memoryDelivery } from './delivery.js';
export type { MailDelivery, MailMessage } from './delivery.js';
export { MAIL_HOST_FUNCTIONS, MAIL_MESSAGE_SCHEMA, MAIL_READ_SCHEMA, MAX_MAIL_BYTES, MAX_MAIL_DEPTH, MAX_MAIL_PARTS, MAX_MAIL_RECIPIENTS, base64urlDecode, base64urlEncode, mailBuild, mailRead } from './message.js';
export type { BuiltMail, MailAddress, MailRefusal, ReadMail } from './message.js';
