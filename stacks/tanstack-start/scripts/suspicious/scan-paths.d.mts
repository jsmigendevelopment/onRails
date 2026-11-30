export const MANIFESTS: readonly string[]
export const skipsFile: (name: string) => boolean
export function skipsDirectory(name: string, atRoot: boolean, hasManifest: () => boolean): boolean
