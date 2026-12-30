// The public types of `hinojs/client/manifest`. Written by `pnpm api:update`: do not edit.

// export ClientManifestOptions
interface ClientManifestOptions {
    apiVersion?: string;
}

// export createClientManifest
declare function createClientManifest(app: App, controllers: Record<string, Class>, options?: ClientManifestOptions): ClientManifest;

// internal ClientManifest
type ClientManifest = Record<string, Record<string, {
    method: string;
    path: string;
    headers?: Record<string, string>;
    withStatus?: true;
    socket?: true;
}>>;
