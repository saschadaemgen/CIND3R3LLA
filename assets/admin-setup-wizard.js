/**
 * The create-a-bot wizard of Engine, Bot setup (CCB-S6-035).
 *
 * ── WHAT THE PAGE IS WITHOUT THIS FILE ───────────────────────────────────────
 *
 * A complete form: every step stands under the one before it and one button creates the
 * bot. Nothing here is needed to create one. With this file the steps stand side by side
 * and slide, one on screen at a time, and the last step shows what is about to be created.
 *
 * ── THE THREE THINGS IT MUST NOT GET WRONG ───────────────────────────────────
 *
 * A step that is off screen is still in the form, so a required field on it still blocks
 * the send, and the browser cannot point at a field it cannot focus. `revealAndReport`
 * brings the step back first (CCB-S5-010, D-162). The steps that are off screen are `inert`,
 * so Tab never walks into a field nobody can see. And the wake word and the internal key
 * follow the bot name only until somebody types in them.
 */
(() => {
  'use strict';

  function parts(wizard) {
    return {
      steps: Array.from(wizard.querySelectorAll('[data-setup-step]')),
      view: wizard.querySelector('[data-setup-view]'),
      track: wizard.querySelector('[data-setup-track]'),
      back: wizard.querySelector('[data-setup-back]'),
      next: wizard.querySelector('[data-setup-next]'),
      finish: wizard.querySelector('[data-setup-finish]'),
      label: wizard.querySelector('[data-setup-step-label]'),
      line: Array.from(wizard.querySelectorAll('[data-setup-steps] > li')),
    };
  }

  function currentStep(wizard) {
    return Number.parseInt(wizard.dataset.setupCurrentStep ?? '0', 10);
  }

  /** What is about to be created, read from the fields themselves. */
  function updateReview(wizard) {
    wizard.querySelectorAll('[data-review-value]').forEach((target) => {
      const name = target.getAttribute('data-review-value');
      if (!name) return;

      const field = wizard.elements.namedItem(name);
      if (field instanceof HTMLSelectElement) {
        target.textContent = field.selectedOptions[0]?.textContent?.trim() ?? field.value;
      } else if (field instanceof HTMLInputElement && field.type === 'checkbox') {
        target.textContent =
          target.getAttribute(field.checked ? 'data-on' : 'data-off') ?? (field.checked ? 'Yes' : 'No');
      } else if (field instanceof HTMLTextAreaElement) {
        target.textContent =
          target.getAttribute(field.value.trim() !== '' ? 'data-set' : 'data-empty') ?? field.value;
      } else if (field instanceof HTMLInputElement) {
        target.textContent = field.value.trim() || 'Not filled in';
      }
    });
  }

  /**
   * The room the step on screen needs. The others are beside it and may be taller.
   *
   * `following` is for a step that is changing height by itself (a text field dragged
   * larger, a line wrapping as the window narrows): the view then keeps to it at once. Moving
   * after it with a motion of its own would cut off what is growing.
   */
  function fit(wizard, following) {
    const data = parts(wizard);
    const step = data.steps[currentStep(wizard)];
    if (!(data.view instanceof HTMLElement) || !(step instanceof HTMLElement)) return;
    data.view.style.transition = following ? 'none' : '';
    data.view.style.height = `${step.offsetHeight}px`;
  }

  function showStep(wizard, requested, focus) {
    const data = parts(wizard);
    const last = data.steps.length - 1;
    const index = Math.max(0, Math.min(requested, last));

    wizard.dataset.setupCurrentStep = String(index);

    // One motion: the row of steps slides by whole steps. The steps that are off screen
    // cannot be focused or clicked, so nothing invisible is ever operated.
    data.steps.forEach((step, stepIndex) => {
      step.inert = stepIndex !== index;
    });
    if (data.track instanceof HTMLElement) {
      data.track.style.transform = `translateX(${index * -100}%)`;
    }
    fit(wizard);

    data.line.forEach((item, itemIndex) => {
      item.setAttribute('data-state', itemIndex < index ? 'done' : itemIndex === index ? 'now' : 'next');
      if (itemIndex === index) item.setAttribute('aria-current', 'step');
      else item.removeAttribute('aria-current');
    });

    if (data.back instanceof HTMLButtonElement) data.back.hidden = index === 0;
    if (data.next instanceof HTMLButtonElement) data.next.hidden = index === last;
    if (data.finish instanceof HTMLButtonElement) data.finish.hidden = index !== last;

    if (data.label) {
      const title = data.steps[index]?.getAttribute('data-step-title') ?? '';
      data.label.textContent = `Step ${index + 1} of ${data.steps.length}: ${title}`;
    }

    if (index === last) updateReview(wizard);

    if (focus) {
      const first = data.steps[index]?.querySelector('input:not([type="hidden"]), select, textarea');
      const target = first instanceof HTMLElement ? first : index === last ? data.finish : null;
      // Without the scroll: the field is still sliding in, and a browser that scrolled to
      // where it is at this instant would push the page sideways.
      if (target instanceof HTMLElement) target.focus({ preventScroll: true });
    }
  }

  /**
   * The step a control lives on, or -1 when it is not inside one.
   */
  function stepIndexOf(wizard, control) {
    const steps = Array.from(wizard.querySelectorAll('[data-setup-step]'));
    for (let i = 0; i < steps.length; i++) {
      if (steps[i].contains(control)) return i;
    }
    return -1;
  }

  /**
   * Refuse OUT LOUD, never in silence (CCB-S5-010, D-162).
   *
   * ── THE DEFECT THIS EXISTS FOR ───────────────────────────────────────────
   *
   * Every required field lives on step one, and only one step is on screen. So an operator
   * who reached the last step with the internal key empty and pressed the create button hit
   * a wall the browser could not describe: native validation blocks the send, tries to focus
   * the offending control, finds it where it cannot take focus, gives up, and logs "An
   * invalid form control with name='slug' is not focusable" to a console no operator has
   * open. The button did nothing, said nothing, and the bot was never created.
   *
   * That is D-162's shape from the other side: not a control that looks live and is dead, but
   * a control that IS live, is required, and cannot be reached to be complained about.
   *
   * So before the native send gets its turn: find the first invalid control, put its step on
   * screen, and only then let the browser report. `reportValidity` can focus it now, so the
   * operator gets the browser's own message on the field itself.
   *
   * Returns true when the form may proceed.
   */
  function revealAndReport(wizard, form, scope) {
    var invalid = (scope || form).querySelector('input:invalid, select:invalid, textarea:invalid');
    if (!invalid) return true;

    var step = stepIndexOf(wizard, invalid);
    if (step >= 0 && String(step) !== wizard.dataset.setupCurrentStep) showStep(wizard, step);

    // After the step is on screen, so the control can actually take focus. Without the reveal
    // this is the exact call that fails silently.
    if (typeof form.reportValidity === 'function') form.reportValidity();
    if (typeof invalid.focus === 'function') invalid.focus({ preventScroll: true });
    return false;
  }

  document.querySelectorAll('form[data-setup-form]').forEach((wizard) => {
    const form = wizard;
    const data = parts(wizard);
    if (data.steps.length === 0) return;

    showStep(wizard, 0);
    // The first placing is not a movement. The slide is switched on a frame later, so the
    // page does not open with a step travelling into place.
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => wizard.classList.add('wz-on'));
    });

    wizard.querySelector('[data-setup-next]')?.addEventListener('click', () => {
      const current = currentStep(wizard);
      // Checked on the way OUT of a step, so a problem is reported where it lives and on the
      // screen it belongs to. Leaving it until the end is what made it unreachable.
      const steps = Array.from(wizard.querySelectorAll('[data-setup-step]'));
      if (form && !revealAndReport(wizard, form, steps[current])) return;
      showStep(wizard, current + 1, true);
    });

    // The last line of defence, for every route to the create button that did not pass a
    // Continue: a browser restoring values, a required field added later on a step nobody
    // walks through.
    wizard.querySelector('[data-setup-finish]')?.addEventListener('click', (event) => {
      if (form && !revealAndReport(wizard, form)) event.preventDefault();
    });

    wizard.querySelector('[data-setup-back]')?.addEventListener('click', () => {
      showStep(wizard, currentStep(wizard) - 1, true);
    });

    // Enter in a field means "go on", not "create the bot now from step one": a browser sends
    // a form on Enter through its first send button, which here is the create button of the
    // last step.
    wizard.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      const target = event.target;
      if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
      if (currentStep(wizard) >= data.steps.length - 1) return;
      event.preventDefault();
      if (data.next instanceof HTMLButtonElement) data.next.click();
    });

    wizard.addEventListener('input', () => updateReview(wizard));
    wizard.addEventListener('change', () => updateReview(wizard));

    // A step changes height when a text field is dragged larger or the window is resized.
    if (typeof window.ResizeObserver === 'function') {
      const watch = new window.ResizeObserver(() => fit(wizard, true));
      data.steps.forEach((step) => watch.observe(step));
    } else {
      window.addEventListener('resize', () => fit(wizard, true));
    }
  });

  /**
   * Identity fields follow the bot name until the operator takes them over (CCB-S5-009,
   * extended to the slug in CCB-S5-010).
   *
   * The wake word used to be derived on the server, invisibly, and an operator finished the
   * wizard without knowing what the bot answered to. The internal key was never derived at
   * all: it has been a required field somebody had to type since the day it was added, and
   * leaving step one without it is what produced a create button that did nothing.
   *
   * Both are pre-filled here, from one listener, because two listeners on one input is how
   * they drift. `dirty` is set by the operator EDITING a field, never by this code writing to
   * it, so overtyping the key and then correcting the bot name does not silently undo the
   * correction. The server normalizes and validates whatever arrives regardless; this is
   * convenience, and it is also what stops the empty case from ever being reached.
   */
  var DERIVE = {
    // The whole name, with its spaces tidied: a wake word may be several words.
    wake: function (name) {
      return name.trim().replace(/\s+/g, ' ').slice(0, 40);
    },
    // Lower case, non-alphanumerics collapsed to single hyphens, trimmed of leading and
    // trailing hyphens so the result always starts with the letter or digit the pattern
    // requires. Capped at the column's 63. A name with nothing usable in it yields '', which
    // leaves the field empty and REQUIRED, so the operator is asked rather than given a key
    // that would be refused by the server a moment later.
    slug: function (name) {
      return name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 63)
        .replace(/-+$/, '');
    },
  };

  document.querySelectorAll('[data-setup-form]').forEach((form) => {
    const name = form.querySelector('[data-wake-source]');
    if (!name) return;

    const targets = [];
    const wake = form.querySelector('[data-wake-word]');
    if (wake) targets.push({ el: wake, from: DERIVE.wake });
    const slug = form.querySelector('[data-derive="slug"]');
    if (slug) targets.push({ el: slug, from: DERIVE.slug });

    targets.forEach((t) => {
      t.dirty = t.el.value.trim() !== '';
      t.el.addEventListener('input', () => {
        t.dirty = true;
      });
    });

    name.addEventListener('input', () => {
      targets.forEach((t) => {
        if (t.dirty) return;
        t.el.value = t.from(name.value);
      });
    });
  });
})();
