/*
 * Engine, Models: the search and the filter over the list of installed models (CCB-S6-035).
 *
 * Served static under the strict page policy: no inline script anywhere. Every model is a row
 * of the table the server rendered, so without this script the whole list is simply shown;
 * the script only hides the rows that do not fit what was typed and chosen.
 */
(() => {
  'use strict';

  const search = document.querySelector('[data-model-search]');
  const roleFilter = document.querySelector('[data-model-role-filter]');
  let items = Array.from(document.querySelectorAll('[data-model-item]'));
  const empty = document.querySelector('[data-model-empty]');
  const count = document.querySelector('[data-model-visible-count]');

  if (items.length === 0) return;

  function applyFilters() {
    const query = search instanceof HTMLInputElement ? search.value.trim().toLowerCase() : '';
    const selectedRole =
      roleFilter instanceof HTMLSelectElement ? roleFilter.value.toLowerCase() : 'all';

    let visible = 0;

    items.forEach((item) => {
      const searchValue = (item.getAttribute('data-search-value') || '').toLowerCase();
      const roleValue = (item.getAttribute('data-role-value') || 'unassigned').toLowerCase();
      const searchMatch = query === '' || searchValue.includes(query);
      const roleMatch =
        selectedRole === 'all' ||
        (selectedRole === 'routed' && roleValue !== 'unassigned') ||
        roleValue.split(' ').includes(selectedRole);

      item.hidden = !(searchMatch && roleMatch);
      if (!item.hidden) visible += 1;
    });

    if (count) count.textContent = String(visible);
    if (empty instanceof HTMLElement) empty.hidden = visible !== 0;
  }

  search?.addEventListener('input', applyFilters);
  roleFilter?.addEventListener('change', applyFilters);
  // The list may be another one after a step, and what does not fit stays hidden.
  document.addEventListener('panel:taken', () => {
    items = Array.from(document.querySelectorAll('[data-model-item]'));
    applyFilters();
  });
})();
