// The public types of `hinojs/storage/s3`. Written by `pnpm api:update`: do not edit.

// export S3StorageOptions
interface S3StorageOptions {
    url: string;
    allowHttp?: boolean;
    region: string;
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken?: string;
    timeout?: number;
}

// export s3Storage
declare function s3Storage(options: S3StorageOptions): StorageAdapter;

// internal PutOptions
interface PutOptions {
    contentType: string;
}

// internal SignDownloadOptions
interface SignDownloadOptions {
    expiresIn: number;
    filename?: string;
}

// internal SignUploadOptions
interface SignUploadOptions {
    expiresIn: number;
    contentType: string;
    size: number;
}

// internal SignedUpload
interface SignedUpload {
    readonly url: string;
    readonly method: 'PUT';
    readonly headers: Readonly<Record<string, string>>;
}

// internal StorageAdapter
interface StorageAdapter {
    put(key: string, body: ReadableStream<Uint8Array> | Uint8Array, options: PutOptions): Promise<void>;
    get(key: string): Promise<StoredFile | undefined>;
    delete(key: string): Promise<void>;
    signDownload?(key: string, options: SignDownloadOptions): Promise<string>;
    signUpload?(key: string, options: SignUploadOptions): Promise<SignedUpload>;
}

// internal StoredFile
interface StoredFile {
    readonly stream: ReadableStream<Uint8Array>;
    readonly size: number;
    readonly contentType: string;
}
