/*
 * A stream's page (CCB-S6-035): putting a colour back to the one the stream ships with.
 *
 * A colour field has no "empty", so a changed colour could only be put back by typing the
 * shipped code into the browser's picker. The button beside it fills the field with that code
 * (the field's data-default) and tells the page that the field changed, so the save bar counts
 * it like any other change. Nothing is saved here.
 *
 * Without a script the button is not shown (streams.css), and the row names the shipped code.
 */
(function () {
  'use strict';

  function fieldOf(button) {
    var name = button.getAttribute('data-use-default');
    var row = button.closest('.rw');
    return row && name ? row.querySelector('input[name="' + name + '"]') : null;
  }

  // Offered only while the colour is not the shipped one.
  function follow(field) {
    var row = field.closest('.rw');
    var button = row ? row.querySelector('[data-use-default]') : null;
    if (button) button.classList.toggle('on', field.value.toLowerCase() !== (field.getAttribute('data-default') || '').toLowerCase());
  }

  document.addEventListener('click', function (event) {
    var button = event.target instanceof Element ? event.target.closest('[data-use-default]') : null;
    if (!button) return;
    var field = fieldOf(button);
    if (!field) return;
    field.value = field.getAttribute('data-default') || field.value;
    // As if it had been chosen in the picker: the save bar and the "changed" note listen for these.
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    follow(field);
    field.focus();
  });

  function watch(event) {
    var field = event.target;
    if (field instanceof HTMLInputElement && field.type === 'color' && field.hasAttribute('data-default')) follow(field);
  }
  document.addEventListener('input', watch);
  document.addEventListener('change', watch);
  // The save bar's Discard puts a field back without an input event, and says so with this one.
  document.addEventListener('panel:reset', watch);
})();
