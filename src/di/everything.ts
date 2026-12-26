/**
 * @internal A proxy that has every property there is, as a service binding or the stub of a Durable Object
 * on Cloudflare, where each is a method of another service. It has no lifecycle hooks, and asking it for
 * one would call that service.
 */
export const hasEverything = (value: object): boolean => 'hino: no such property' in value
