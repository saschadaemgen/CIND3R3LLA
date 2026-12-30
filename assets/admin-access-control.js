/*
 * Moderation, "Who may use her": what a script adds to the forms that open in their place.
 *
 * Every form on the page is a <details> holding a real <form>, so it opens, is filled in and
 * is sent with no script at all. This adds two conveniences and nothing the page depends on:
 * the cursor goes into the first field when a form opens, and Escape closes the form again.
 *
 * Loaded from /assets with `defer`, so it runs under the strict page policy: no inline script,
 * no inline handler.
 */
(() => {
  'use strict';


  function firstField(form) {
    return form.querySelector('input:not([type="hidden"]), select, textarea');
  }

  function wire(form) {
    if (form.accessWired) return;
    form.accessWired = true;
    form.addEventListener('toggle', () => {
      if (!form.open) return;
      const field = firstField(form);
      if (!field) return;
      // After the frame in which the panel starts the slide, and without a jump: the form is
      // already where the operator pressed.
      requestAnimationFrame(() => field.focus({ preventScroll: true }));
    });

    form.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !form.open) return;
      const summary = form.querySelector('summary');
      if (!summary) return;
      event.preventDefault();
      // Through the summary, so the panel's own slide closes it, and the focus stays on
      // what opens it again.
      summary.click();
      summary.focus();
    });
  }
  const wireAll = () => document.querySelectorAll('details[data-access-form]').forEach(wire);
  wireAll();
  document.addEventListener('panel:new', wireAll);
})();
