/** A secret for checks that empty messages or look names up: the program never runs without one. */
process.env['SESSION_SECRET'] ??= 'a-made-up-secret-for-this-check-only-0123456789';
