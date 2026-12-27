/**
 * A file that is not published, for good (D-298): it cannot be cleaned, or it holds something
 * that runs or loads. Apart from a FAULT (a full disk, a missing program), which is tried again.
 *
 * The reason is shown to the operator. It never names the file or quotes anything from it.
 */
export class Refusal extends Error {
  override readonly name = 'Refusal';
}
