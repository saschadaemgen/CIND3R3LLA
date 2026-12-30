/**
 * Operator image upload for the console (CCB-S4-047, generalised under CCB-S5-007).
 *
 * ── WHY THE BYTES ARE BASE64 IN AN ORDINARY FORM FIELD ───────────────────────
 *
 * The console has no multipart parser and this is not the place to add one. A multipart
 * decoder is a new dependency parsing attacker-shaped input on the most hostile surface in
 * the product, bought to move a handful of operator images that the server re-encodes anyway.
 *
 * So the file is read here, base64'd, and posted as a normal field that `@fastify/formbody`
 * already handles. Nothing about the server's treatment changes: the bytes are decoded and
 * re-encoded by sharp, which is what actually makes them safe, and a file sharp cannot read
 * is refused.
 *
 * The size check here is a courtesy, not a control. The server enforces the real one.
 *
 * ── WHY IT IS NOT CALLED admin-recital.js ANY MORE ───────────────────────────
 *
 * It was, and it was written for the one page that had an upload. The bot avatar (CCB-S5-007)
 * is the same problem again: read a file the operator chose, hand the bytes to a server route
 * that re-encodes them. A second copy of this under a second name would be two files to fix
 * the day a browser changes how `FileReader` reports an error. So the hook is
 * `data-image-upload` rather than `data-recital-upload`, and the page decides where the form
 * posts.
 */

(function () {
  'use strict';

  // CCB-S5-044: the music page moves tracks through the same hook, so the bound
  // became per-form (`data-max-bytes`) and a form may carry a `fileName` field
  // the server reads the extension from. Absent both, nothing changes.
  function maxBytes(form) {
    var raw = form.getAttribute('data-max-bytes');
    var n = raw ? parseInt(raw, 10) : NaN;
    return isFinite(n) && n > 0 ? n : DEFAULT_MAX_BYTES;
  }

  var DEFAULT_MAX_BYTES = 8 * 1024 * 1024;

  function wire(form) {
    if (form.uploadWired) return;
    form.uploadWired = true;
    var input = form.querySelector('input[type="file"]');
    var payload = form.querySelector('input[name="imageData"]');
    // CCB-S5-022: the knowledge base uploads TEXT through this same path, and its server
    // route needs the filename to decide the format. Optional, so the two image pages that
    // do not carry the field are untouched.
    var nameField = form.querySelector('input[data-upload-name]');
    // What the ready line says. The image pages say the bytes are re-encoded, which is true
    // for them and false for a text document, so the page supplies its own sentence.
    var readyNote = form.getAttribute('data-upload-ready') ||
      ' is ready. It is re-encoded on the server.';
    var status = form.querySelector('[data-image-upload-status]');
    var submit = form.querySelector('button[type="submit"]');
    if (!input || !payload || !submit) return;

    // The resting line the page rendered, kept so clearing the chooser restores it instead
    // of blanking it (CCB-S5-008). An empty status line beside a disabled button is how the
    // panel came to explain nothing at all about why nothing happened.
    var idle = status ? status.textContent : '';

    submit.disabled = true;

    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      var nameField = form.querySelector('input[name="fileName"]');
      payload.value = '';
      if (nameField) nameField.value = '';
      submit.disabled = true;
      if (!file) {
        if (status) status.textContent = idle;
        return;
      }
      if (file.size > maxBytes(form)) {
        if (status) {
          status.textContent =
            'That file is ' + Math.round(file.size / 1024) + ' kB, over the ' +
            Math.round(maxBytes(form) / (1024 * 1024)) + ' MB limit.';
        }
        return;
      }
      if (status) status.textContent = 'Reading ' + file.name + '...';

      var reader = new FileReader();
      reader.onerror = function () {
        if (status) status.textContent = 'That file could not be read.';
      };
      reader.onload = function () {
        var result = String(reader.result || '');
        var comma = result.indexOf(',');
        if (comma < 0) {
          if (status) status.textContent = 'That file could not be read.';
          return;
        }
        if (nameField) nameField.value = file.name;
        payload.value = result.slice(comma + 1);
        if (nameField) nameField.value = file.name;
        submit.disabled = false;
        if (status) {
          status.textContent = file.name + readyNote;
        }
      };
      reader.readAsDataURL(file);
    });
  }

  function wireAll() {
    document.querySelectorAll('form[data-image-upload]').forEach(wire);
  }
  wireAll();
  document.addEventListener('panel:new', wireAll);
  // The page was taken over after another step: a file chosen here and not sent is read once more.
  document.addEventListener('panel:taken', function () {
    document.querySelectorAll('form[data-image-upload]').forEach(function (form) {
      var input = form.querySelector('input[type="file"]');
      var payload = form.querySelector('input[name="imageData"]');
      if (input && payload && payload.value === '') input.dispatchEvent(new Event('change'));
    });
  });
})();
