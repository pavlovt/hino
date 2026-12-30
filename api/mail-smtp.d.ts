// The public types of `hinojs/mail/smtp`. Written by `pnpm api:update`: do not edit.

// export SmtpOptions
interface SmtpOptions {
    url: string;
    plaintext?: boolean;
}

// export smtp
declare function smtp({ url, plaintext }: SmtpOptions): MailTransport;

// internal MailAttachment
type MailAttachment = {
    filename: string;
    contentType?: string;
} & ({
    content: string | Uint8Array;
    key?: never;
} | {
    key: string;
    content?: never;
});

// internal MailTransport
interface MailTransport {
    send(mail: TransportMail): Promise<{
        rejected?: Refused[];
    } | undefined>;
    close?(): void | Promise<void>;
}

// internal Mailbox
interface Mailbox {
    name?: string;
    address: string;
}

// internal OutgoingMail
interface OutgoingMail {
    messageId: string;
    from: Mailbox;
    to: Mailbox[];
    subject: string;
    text?: string;
    html?: string;
    replyTo?: Mailbox;
    attachments?: MailAttachment[];
    envelope?: string[];
}

// internal Refused
interface Refused {
    address: string;
    responseCode?: number;
}

// internal TransportMail
interface TransportMail extends Omit<OutgoingMail, 'attachments'> {
    attachments?: Array<{
        filename: string;
        contentType?: string;
        content: string | Uint8Array;
    }>;
}
