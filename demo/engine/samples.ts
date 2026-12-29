/** What is known about the sample files that lie beside the pages: songs, pictures, a film. */
export interface SampleFile {
  /** Its address in the demo, with the digest of the file in it. */
  url: string;
  mime: string;
  size: number;
  width?: number;
  height?: number;
  seconds?: number;
  /** The colour a channel's sign has in the stream. */
  colour?: [number, number, number];
}
let known: Record<string, SampleFile> = {};
export function setSamples(files: Record<string, SampleFile>): void {
  known = files;
}
export const sample = (name: string): SampleFile | undefined => known[name];
