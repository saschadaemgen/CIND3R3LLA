/** The code for an authenticator app, drawn as lines instead of on a canvas, which a worker has not. */
// @ts-expect-error a part of the package that it does not describe
import * as core from '../../../node_modules/qrcode/lib/core/qrcode.js';
// @ts-expect-error the same
import * as svg from '../../../node_modules/qrcode/lib/renderer/svg-tag.js';

export default {
  toDataURL: (text: string, o: object): Promise<string> =>
    Promise.resolve(`data:image/svg+xml;base64,${btoa((svg as { render(q: unknown, o: object): string }).render((core as { create(t: string, o: object): unknown }).create(text, o), o))}`),
};
