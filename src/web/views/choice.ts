import { html, raw } from '../html.js';
import type { Control } from './ui.js';

/** One choice out of a few, as radio buttons, so it works with no script. */
export function choice(
  name: string,
  current: string,
  options: readonly { value: string; label: string; note?: string }[],
  label: string,
  /** What it is when nobody chose. Named in the note, and marked as changed when it differs. */
  def?: string,
): Control {
  return {
    name,
    wide: true,
    changed: def !== undefined && current !== def,
    html: html`<div class="cv-opts" role="radiogroup" aria-label="${label}">
      ${options.map(
        (o) =>
          html`<label class="cv-opt"
            ><input type="radio" name="${name}" value="${o.value}" data-ctl="${name}" ${o.value === current
              ? raw('checked')
              : ''} /><span
              ><span class="cv-opt-l">${o.label}</span>${o.note
                ? html`<span class="cv-opt-n">${o.note}</span>`
                : ''}</span
            ></label
          >`,
      )}
    </div>`,
  };
}
