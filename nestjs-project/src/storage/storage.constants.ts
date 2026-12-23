/** Client bound to the endpoint reachable inside the Compose network. */
export const INTERNAL_S3_CLIENT = Symbol('INTERNAL_S3_CLIENT');

/** Client used only to sign URLs for the endpoint that clients can reach. */
export const PUBLIC_S3_CLIENT = Symbol('PUBLIC_S3_CLIENT');
