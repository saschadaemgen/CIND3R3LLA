/**
 * Texts that WERE shipped defaults (CCB-S6-024).
 *
 * THE DEFECT. Saving the Voice page stored a copy of every text she can say, edited or
 * not. A stored copy of a default is indistinguishable from an operator's own wording, so
 * when a default was later rewritten the deployment kept the old one: production offered
 * "Shall I bring them to you?" for months after the source had removed it, and went on
 * telling members a withdrawal "cannot be undone" after hiding had been built.
 *
 * WHAT THIS IS. One fingerprint per text that this repository shipped as a default: every
 * text at the commit before this briefing changed any of them, plus the ten older ones
 * found stored in production, each verified word for word against the git history. A
 * stored text whose fingerprint is listed is read as NEVER EDITED, so the deployment gets
 * today's default. A text the operator really wrote matches nothing here and is left alone.
 *
 * A FINGERPRINT RATHER THAN THE TEXT, because the list is two languages times every key
 * and nobody needs to read it; `scripts/gen-former-defaults.ts` prints the current ones.
 *
 * WHAT KEEPS IT FROM GROWING. A text equal to its default is no longer stored at all (see
 * `sparsePersona` in settings.ts), so a record written from this briefing on holds only
 * real edits and can never go stale this way. The list is for records written before.
 *
 * ONE KNOWN COST: an operator cannot deliberately keep a wording she used to ship with,
 * because it reads as unedited. Changing a single character of it is enough.
 */
import { createHash } from 'node:crypto';

/** The fingerprint of one text: line endings and outer whitespace do not count. */
export function fingerprint(text: string): string {
  return createHash('sha256')
    .update(text.replace(/\r\n/g, '\n').trim(), 'utf8')
    .digest('hex')
    .slice(0, 16);
}

const FORMER: ReadonlySet<string> = new Set([
  'de.alreadyDestroyed:c0393718e16baa9c',
  'de.alreadyHidden:18e0386b70dce227',
  'de.bookIsRules:18f85b666ae704e7',
  'de.bookIsRulesOnly:3627d35c3e396570',
  'de.bookNoSuchSubject:9f541d7b0bc94c63',
  'de.bookOpening:a4ec6a07705343a9',
  'de.bridgeAnonymousChannel:f291795150c4a823',
  'de.bridgeAttribution:bad481d8fa437799',
  'de.bridgeMore:c2398eb289e8b33b',
  'de.cancelled:a3eb6e8c943c93f1',
  'de.cannotSeeMember:2d91f9ab6321cf77',
  'de.choiceNotRevoked:01fe9f1a0683381c',
  'de.conversationUnavailable:9bcf5f1f7af55fd4',
  'de.conversion:23589ef3553f628f',
  'de.deleteConfirm:a2950a1a83dbd742',
  'de.deleteDeferred:92891fbf29bed08d',
  'de.deleteNeedsWord:c39b25c3987b3058',
  'de.deleteNothing:eeb14b4fe173ac6d',
  'de.deleteRetrying:60cf910318cbb8bb',
  'de.deleted:b625ee44091dd6a9',
  'de.extrasConfirm:5e167b1f81fae777',
  'de.extrasShown:d240b8bcc0e831d3',
  'de.help:5ef1985df2f58390',
  'de.help:ca37c580f73e0500',
  'de.hidden:0d4625b33a62fbf5',
  'de.knowledgeSources:99ff4d037c8954c6',
  'de.moderationAction:f1c081af5a7be557',
  'de.moderationWarning:214ef40bf35d594c',
  'de.musicBusy:b58a02b3f0709c59',
  'de.musicClosest:60f63fe0a60d0922',
  'de.musicGenreTracks:054e960bdd3b7a3b',
  'de.musicGenreYes:f16a609abae4ba59',
  'de.musicGenresSome:f7ff6bc188a27084',
  'de.musicNoMatch:efe16cf58789c4a5',
  'de.musicNoPlaylists:e1e7903b01a4d063',
  'de.musicNotHeld:ced78aa7c222587e',
  'de.musicNotUnderstood:1410be05aa23637c',
  'de.musicNothingToFollow:36a752c14137b96d',
  'de.musicOverview:0664c9c8d21780c9',
  'de.musicPlaylists:5b089aa4ba24dda5',
  'de.musicSendFailed:4f088b2d9c289916',
  'de.musicTracks:f34adb722adef48e',
  'de.musicUnavailable:8f6d57a89fe87931',
  'de.musicUnknownPlaylist:820b91dff640876e',
  'de.musicUnknownTrack:4de1ffb3289639be',
  'de.musicUploadNoFile:f646d010d6316c14',
  'de.musicUploadNotAudio:4bd7d3c7226580e7',
  'de.musicUploadOff:e840d0fd406f54b7',
  'de.musicUploadTooLarge:90970f5493d2e65e',
  'de.musicWhich:cbd7d3837e0c0af5',
  'de.notUnderstood:283eb436acfc6386',
  'de.price:2436cbb813e01bd7',
  'de.priceAmbiguous:4a76e4e1c06c39a7',
  'de.priceThrottled:5f18645073457e1e',
  'de.priceUnavailable:ac2348f0937febe7',
  'de.priceUnknownAsset:91926871551e59ff',
  'de.publishConfirm:45fc40c2de0addde',
  'de.published:73da83cd8e199090',
  'de.redactedMember:ac1a8eb4cd531d40',
  'de.refuseSetAside:981caeba4d8f7bed',
  'de.refuseThirdParty:9b0a9c90d6cd5ee2',
  'de.restoreConfirm:efeb87236685cca5',
  'de.restoreNotDeleted:35153b898bdbcc53',
  'de.restored:5acd0f48d940fe7e',
  'de.revokeChoice:52467886727fce7c',
  'de.rulesNoElimination:9f7016a4c82773f2',
  'de.rulesNoSuchLaw:34fc4385e2341375',
  'de.searchEmpty:a661c62e18ddd478',
  'de.searchIrrelevant:681a377db2112216',
  'de.searchNoQuery:6088c6616b7c94d2',
  'de.searchNoWords:1943778ea269daa4',
  'de.searchRefused:4d2e4650e5b64654',
  'de.searchResult:11226bcedd8243bd',
  'de.searchResult:8cf5602a29abb673',
  'de.searchSources:151065067e17a75f',
  'de.searchSources:26dd42dd56938767',
  'de.searchUnavailable:67b4b12ff8027142',
  'de.searchUnchecked:06940ea808c3594a',
  'de.snippetNote:57be5393736e3ce1',
  'de.songAboutMe:2d546e08ca6b16c1',
  'de.status:cecde9ab9a26718a',
  'de.undo:cac4dbe389500810',
  'de.undoNotRevocation:cac9373ca1d94c5b',
  'de.undoNothing:8d2b4a5f2558ca7b',
  'de.unpublishConfirm:b5dbe559008ae7bd',
  'de.unpublishConfirm:c3d8b57fbddfb730',
  'de.unpublished:8b84f75a6c19ab4a',
  'de.unpublished:98c06ffe456989d8',
  'de.unsureNote:1f8fd5e547c5c48d',
  'en.alreadyDestroyed:494f0ec33c86edf1',
  'en.alreadyHidden:bbe34e06594e2031',
  'en.bookIsRules:1919e1b142b9c8d0',
  'en.bookIsRulesOnly:dd0732c134e2f264',
  'en.bookNoSuchSubject:69eeee3f7275c6b9',
  'en.bookOpening:40030d7b61b4c386',
  'en.bridgeAnonymousChannel:c4536dd4b7e0b943',
  'en.bridgeAttribution:23b2c0a679892422',
  'en.bridgeMore:d24d05df0cd4b59b',
  'en.cancelled:c2286a45f1f3f05d',
  'en.cannotSeeMember:5275aafa9c1a06d7',
  'en.choiceNotRevoked:0d6e3ee4adfd09e0',
  'en.conversationUnavailable:fe10804b4d598ec2',
  'en.conversion:ff525a12b694133c',
  'en.deleteConfirm:66e2abfe2d1a1525',
  'en.deleteDeferred:76b58a632c9f3a39',
  'en.deleteNeedsWord:d80793a977790ffd',
  'en.deleteNothing:ff045cccbcd4af30',
  'en.deleteRetrying:a376184e35776260',
  'en.deleted:310142215c568778',
  'en.extrasConfirm:e53208132cdbff61',
  'en.extrasShown:b647d07970b13cda',
  'en.help:6a3b62b11db9903b',
  'en.help:72396c8403a10a98',
  'en.hidden:af21f87cb8107621',
  'en.knowledgeSources:d27e3797f1f8efea',
  'en.moderationAction:b00f4da28a844231',
  'en.moderationWarning:b72a2553cd8be824',
  'en.musicBusy:ce1ad267a7bcacb3',
  'en.musicClosest:137f50d5eeaf6aca',
  'en.musicGenreTracks:6b535fe44402f00f',
  'en.musicGenreYes:6b8077b2a4a76aeb',
  'en.musicGenresSome:6e6bdc24a6ab3fb9',
  'en.musicNoMatch:a0b20c2592120d35',
  'en.musicNoPlaylists:2e7122cf02d42968',
  'en.musicNotHeld:9ef351e08490dcf9',
  'en.musicNotUnderstood:fbdf24253a96a753',
  'en.musicNothingToFollow:e143936f28c75d8e',
  'en.musicOverview:3484685664a2df6d',
  'en.musicPlaylists:5c99c86a7497f720',
  'en.musicSendFailed:258a93f7b507628e',
  'en.musicTracks:f1eba40a28c06955',
  'en.musicUnavailable:9b039c4f0d2e143f',
  'en.musicUnknownPlaylist:96197ee6f0c79c02',
  'en.musicUnknownTrack:8ff9ba4cdf936b53',
  'en.musicUploadNoFile:84d1462ea1bf44a1',
  'en.musicUploadNotAudio:9707d7d07ff4ffb8',
  'en.musicUploadOff:0ecfa9a118acf4bc',
  'en.musicUploadTooLarge:4025a79d19c62788',
  'en.musicWhich:2ab555784d4b9d2a',
  'en.notUnderstood:1c312bd811675eea',
  'en.price:087eb351bb2cbef1',
  'en.priceAmbiguous:cf20e6fb78d90fdd',
  'en.priceThrottled:38425a538fa3f5e6',
  'en.priceUnavailable:3ff4ad780c742b17',
  'en.priceUnknownAsset:e9ae302e71c22c36',
  'en.publishConfirm:1bb5f7c002967122',
  'en.published:9c6e8382844ef413',
  'en.redactedMember:4103a653c63a12e8',
  'en.refuseSetAside:576fbcd8891dc46c',
  'en.refuseThirdParty:5464fcca26b48b27',
  'en.restoreConfirm:ca33ead837c3239d',
  'en.restoreNotDeleted:dadb1674f7ed095a',
  'en.restored:b87fb5e05d6f72c8',
  'en.revokeChoice:71c6a9a45778515c',
  'en.rulesNoElimination:24e364a9f5cc19dd',
  'en.rulesNoSuchLaw:067ddb8693ba9434',
  'en.searchEmpty:62cb967af8f9c2dc',
  'en.searchIrrelevant:9d8be69034dc6323',
  'en.searchNoQuery:3203210ca2a999c5',
  'en.searchNoWords:e54c6fabe204a91a',
  'en.searchRefused:0c44a1303a1fe3f8',
  'en.searchResult:4cd8c1ca434a3455',
  'en.searchResult:809a2ff2ae0a8494',
  'en.searchSources:2d76c226324b75da',
  'en.searchSources:febfa378c1f4226e',
  'en.searchUnavailable:870d1e41a6e668a4',
  'en.searchUnchecked:21b89d4133af9a6e',
  'en.snippetNote:1b365b75e3f05fdd',
  'en.songAboutMe:f838a685317d2120',
  'en.status:ec2548b1d6ee176b',
  'en.undo:be1b7808bb008b9c',
  'en.undoNotRevocation:0840aa4fb2915c99',
  'en.undoNothing:f4c85b29e7b3cac2',
  'en.unpublishConfirm:05a335eea1279d8a',
  'en.unpublishConfirm:6391e8a5a55e88b1',
  'en.unpublished:6f94c38fddad521b',
  'en.unpublished:acc1dfe34fd988d3',
  'en.unsureNote:bddad7b79879cade',
]);

/** Was this exact text once the shipped default for this key in this language? */
export function wasShippedDefault(lang: string, key: string, text: string): boolean {
  return FORMER.has(`${lang}.${key}:${fingerprint(text)}`);
}

/** How many fingerprints are listed. For the check that the list was not emptied. */
export const FORMER_DEFAULT_COUNT = FORMER.size;
