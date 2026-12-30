/**
 * The mark in the browser's tab (CCB-S6-061), named in the head of every document this program
 * writes. The files are the operator's own, tuned to the pixel grid: they are copied from
 * `assets/icons` as they are and never drawn anew. They do not follow the panel's accent colour.
 *
 * The addresses lie under `/assets/`, which is open to everybody and is a folder of plain files in
 * the demo as well. `/favicon.ico` is answered too, for whoever asks without having read a page.
 */
export const ICON_FILES = ['favicon.ico', 'icon-96.png', 'icon-192.png', 'apple-touch-icon.png'] as const;

export const ICON_LINKS =
  '<link rel="icon" href="/assets/favicon.ico" sizes="16x16 20x20 24x24 32x32 40x40 48x48" />' +
  '<link rel="icon" type="image/png" href="/assets/icon-96.png" sizes="96x96" />' +
  '<link rel="icon" type="image/png" href="/assets/icon-192.png" sizes="192x192" />' +
  '<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png" sizes="180x180" />';
