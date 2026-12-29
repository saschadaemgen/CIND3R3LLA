/** The environment the panel's code reads at its start. Read first, before any of it is loaded. */
import { ORIGIN, ROOT } from '../sample/world.js';
import { process } from './shims/globals.js';

Object.assign(process.env, {
  LOCAL_AI_ENABLED: 'true',
  LOCAL_AI_BASE_URL: 'http://127.0.0.1:11434',
  LOCAL_AI_MODEL: 'qwen3:14b',
  LOCAL_AI_TIMEOUT_MS: '20000',
  DATABASE_URL: 'postgres://sample:sample@127.0.0.1:5432/sample',
  MEDIA_ROOT: `${ROOT}/media`,
  MUSIC_ROOT: `${ROOT}/music`,
  ASSET_ROOT: `${ROOT}/assets`,
  BRIDGE_MEDIA_ROOT: `${ROOT}/bridge`,
  QUARANTINE_ROOT: `${ROOT}/quarantine`,
  SIMPLEX_FILES_FOLDER: `${ROOT}/files`,
  SESSION_SECRET: 'sample-session-secret-sample-session-secret',
  PUBLIC_ORIGIN: ORIGIN,
  ADMIN_USERNAME: 'operator',
});
