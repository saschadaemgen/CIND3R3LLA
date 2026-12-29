/** In the place of `pg`: the pool of one is the sample database in this tab (demo/engine/database.ts). */
import { client, query } from '../database.js';
export class Pool {
  on(): this { return this; }
  query = query;
  connect = client;
  end(): Promise<void> { return Promise.resolve(); }
}
export const types = { setTypeParser: (): void => undefined };
export default { Pool, types };
