// R1-59: one implementation for the app and Node account/migration commands.
export { ENCRYPTED_MARKER, EncryptedDataError, encryptedDataRequired, assertEncryptedData, assertEncryptedPath } from './encryptedPaths.mjs';
export interface DataGuardOptions {
  env?: NodeJS.ProcessEnv;
  repoDir?: string;
  dataDir?: string;
  deviceOf?: (target: string) => number;
  verifyImage?: (image: string, mount: string) => void;
}
