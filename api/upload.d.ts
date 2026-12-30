// The public types of `hinojs/upload`. Written by `pnpm api:update`: do not edit.

// export UploadField
interface UploadField {
    readonly kind: 'field';
    readonly name: string;
    readonly value: string;
}

// export UploadFile
interface UploadFile {
    readonly kind: 'file';
    readonly name: string;
    readonly filename: string | undefined;
    readonly contentType: string;
    readonly stream: ReadableStream<Uint8Array>;
}

// export UploadLimits
interface UploadLimits {
    maxFileSize: number;
    maxFiles?: number;
    maxFields?: number;
    maxFieldSize?: number;
    maxHeaderSize?: number;
}

// export UploadPart
type UploadPart = UploadField | UploadFile;

// export uploadParts
declare function uploadParts(c: Context, limits: UploadLimits): AsyncGenerator<UploadPart, void, undefined>;

// external Context from 'hono'
