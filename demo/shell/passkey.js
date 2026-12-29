/* In the place of the browser's passkey window: a sample passkey, given after a moment. */
(function () {
  'use strict';
  var shell = window.parent.demo;
  function later(what) {
    shell.say('Sample passkey: your device would ask for your finger or your PIN here.');
    return new Promise(function (done) {
      setTimeout(function () {
        done(what);
      }, 900);
    });
  }
  window.SimpleWebAuthnBrowser = {
    browserSupportsWebAuthn: function () {
      return true;
    },
    startRegistration: function () {
      var id = 'sample-' + Math.random().toString(36).slice(2, 12);
      return later({ id: id, rawId: id, type: 'public-key', response: { attestationObject: '', clientDataJSON: '', transports: ['internal'] }, clientExtensionResults: {} });
    },
    startAuthentication: function () {
      return later({ id: 'sample', rawId: 'sample', type: 'public-key', response: {}, clientExtensionResults: {} });
    },
  };
})();
