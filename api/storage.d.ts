// The public types of `hinojs/storage`. Written by `pnpm api:update`: do not edit.

// export PutOptions
interface PutOptions {
    contentType: string;
}

// export SignDownloadOptions
interface SignDownloadOptions {
    expiresIn: number;
    filename?: string;
}

// export SignUploadOptions
interface SignUploadOptions {
    expiresIn: number;
    contentType: string;
    size: number;
}

// export SignedUpload
interface SignedUpload {
    readonly url: string;
    readonly method: 'PUT';
    readonly headers: Readonly<Record<string, string>>;
}

// export Storage
declare class Storage {
    constructor(adapter: StorageAdapter);
    put(key: string, body: StorageBody, options?: {
        contentType?: string;
    }): Promise<void>;
    get(key: string): Promise<StoredFile | undefined>;
    delete(key: string): Promise<void>;
    signDownload(key: string, options: SignDownloadOptions): Promise<string>;
    signUpload(key: string, options: SignUploadOptions): Promise<SignedUpload>;
}

// export StorageAdapter
interface StorageAdapter {
    put(key: string, body: ReadableStream<Uint8Array> | Uint8Array, options: PutOptions): Promise<void>;
    get(key: string): Promise<StoredFile | undefined>;
    delete(key: string): Promise<void>;
    signDownload?(key: string, options: SignDownloadOptions): Promise<string>;
    signUpload?(key: string, options: SignUploadOptions): Promise<SignedUpload>;
}

// export StorageBody
type StorageBody = ReadableStream<Uint8Array> | Uint8Array | string;

// export StorageOptions
interface StorageOptions {
    adapter: StorageAdapter;
}

// export StoredFile
interface StoredFile {
    readonly stream: ReadableStream<Uint8Array>;
    readonly size: number;
    readonly contentType: string;
}

// export diskStorage
declare function diskStorage(root: string): StorageAdapter;

// export memoryStorage
declare function memoryStorage(): StorageAdapter;

// export storage
declare function storage(options: StorageOptions): Plugin;
