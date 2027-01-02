/**
 * The conversation settings, on the pages of the new structure (CCB-S6-035).
 *
 * One record holds how she listens and every sentence she says in a fixed situation. It was
 * one page with twelve sections; it is now the pages an operator looks for it on:
 *
 *   Conversation   Addressing, Replies and limits, Memory, Nicknames, Answer checks,
 *                  Ignored messages
 *   Character      Voice and texts, About herself, Language
 *   Publishing     the consent words (shown by consent.ts) and Archive, What is published
 *
 * ── ONE ROUTE SAVES ALL OF IT, AS BEFORE ─────────────────────────────────────
 *
 * Every form posts to `POST /interaction` with `section=...`, under the field names it always
 * had. With `botProfileId` only the settings that belong to one bot are written, as that
 * bot's own values; with `botScope=shared` the section goes to the record all bots share.
 *
 * What is new is that a section of the old page is often TWO forms now, one for this bot and
 * one for all bots, or stands on two pages. A form therefore says which fields it carries
 * (`_fields`), and the handler leaves every other field of that section as it is stored. A
 * request without `_fields` is the whole section, exactly as it always was.
 *
 * Blanking a sentence restores the one she ships with rather than muting her.
 */

import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  ADDRESSING_MODES,
  DEFAULT_INTERACTION,
  normalizeInteraction,
  isOldHelpTemplate,
  wakeWordProblem,
  MAX_PREFIX_CHARS_BOUND,
  MAX_PREFIX_WORDS_BOUND,
  REPLY_LANGUAGE_MODES,
  PERSONA_KEYS,
  SHIPPED_LANGS,
  WAKE_WORD_MAX_CHARS,
  type AddressingMode,
  type InteractionSettings,
  type PersonaKey,
  type ReplyLanguageMode,
} from '../../interaction/settings.js';
import {
  DEFAULT_ARCHIVE,
  MEMBER_CATEGORIES,
  REPLY_CATEGORIES,
  type MemberCategory,
  type ReplyCategory,
} from '../../archive/settings.js';
import { LEGAL_ADDRESS_MAX, type LegalPages } from '../../interaction/legal-pages.js';
import { recentNearMisses, type NearMissReason } from '../../interaction/near-misses.js';
import { SERVED_CONTEXT_TOKENS } from '../../interaction/reasoning.js';
import {
  conversationSummary,
  recentConversations,
  type ConversationOutcome,
} from '../../interaction/conversation-log.js';
import { forgedLineCount, recentForgedLines } from '../../interaction/forgery-log.js';
import { blockedNameCount, recentBlockedNames } from '../../interaction/blocked-name-log.js';
import {
  memberClaimCount,
  memoryDenialCount,
  recentMemberClaims,
  recentMemoryDenials,
} from '../../interaction/member-claim-log.js';
import {
  inventedRefusalCount,
  recentInventedRefusals,
} from '../../interaction/invented-refusal-log.js';
import { recentSelfClaims, selfClaimCount } from '../../interaction/self-claim-log.js';
import { MIN_BLOCKED_NAME_CHARS } from '../../interaction/ollama-reply.js';
import { markersFromTemplates } from '../../interaction/protected-text.js';
import { setThinker, testAiRuntimeConnection } from '../../interaction/ai-runtime.js';
import { html, page, raw, type SafeHtml } from '../html.js';
import type { ViewContext } from '../server.js';
import { provideSlot } from '../panel/slots.js';
import {
  actionForm,
  field,
  flash,
  fmtDate,
  pageHead,
  row,
  scopeText,
  section,
  slug,
  table,
  tag,
  textLink,
  truncate,
  type Control,
  type FormSpec,
  symbolFor,
} from './ui.js';
import { choice } from './choice.js';
import {
  SETTING_SCOPES,
  applySettingOverrides,
  describeSettingScopes,
  readPath,
  retortsForBot,
  wakeWordForNewBot,
  wakeWordState,
  type SettingOverride,
  type SettingScopeView,
  type WakeWordState,
} from '../../interaction/setting-scope.js';
import {
  botDisplayName,
  clearSettingOverride,
  listAllSettingOverrides,
  listSettingOverridesForBot,
  setSettingOverride,
} from '../../db/interaction-overrides.js';
import { listBotOnboardingProfiles } from '../../profiles/bot-onboarding.js';
import { writeAudit } from '../../db/audit.js';
import { systemPrompt } from '../../interaction/ollama-reply.js';
import { currentPromptRules } from '../../interaction/prompt-rule-service.js';
import { replyCharBudget } from '../../interaction/personality.js';
import { previewPersonality } from '../preview-personality.js';
import { botIdentity } from '../../interaction/settings.js';
import { previewMusicFacts } from '../music-facts.js';
import { herTimeZone } from '../../interaction/her-day.js';
import { MAX_HISTORY_LIMITS } from '../../interaction/history.js';
import { resolveSelectedBot, type SelectedBot } from '../selected-bot.js';
import { failureText } from '../failure.js';

const D = DEFAULT_INTERACTION;

/* ── Her fixed sentences: what each is for ───────────────────────────────── */

/**
 * Every sentence, with the situation it is said in and what the panel fills in.
 *
 * A total record over the keys, so a sentence added to her without a name here does not
 * compile.
 */
const PERSONA_TEXT: Record<PersonaKey, { label: string; hint: string }> = {
  publishConfirm: {
    label: 'Asking before she publishes a member',
    hint: 'Asked when a member wants to be published, in whatever words or with /publish. She adds herself what it covers: name, picture and reactions.',
  },
  extrasConfirm: {
    label: 'Asking a published member about picture and reactions',
    hint: 'Asked of a member whose words are already public: may their picture and their reactions be shown too?',
  },
  extrasShown: { label: 'Picture and reactions are now included', hint: 'Said once a member said yes to picture and reactions. {wake} is her name.' },
  published: { label: 'A member is now published', hint: 'Said once a member agreed to be published. {wake} is her name.' },
  unpublishConfirm: {
    label: 'Asking before she takes a member off the public archive',
    hint: 'Asked when she is not certain that a member wants to be taken off. Where the words are plain, and for /unpublish, she does it at once and asks nothing.',
  },
  unpublished: {
    label: 'A member is no longer published',
    hint: 'Said once their messages have left the public archive.',
  },
  refuseThirdParty: { label: 'Refusing to act for somebody else', hint: 'One wording in each line. With two or more, a group never gets the same one twice in a row. ' + 'Said when a member asks her to publish or unpublish somebody else. {name} is the other person.' },
  consentWhose: {
    label: 'Asking whom a member means before anything is published',
    hint: 'Asked when it is not clear whether the member means themselves. {ask} is the sentence the member should say if they mean themselves.',
  },
  cancelled: {
    label: 'The member answered no to her question',
    hint: 'Said when a member answers one of her questions with a no. Nothing changes.',
  },
  undo: {
    label: 'Undo: done',
    hint: 'Said when a member took back their last consent decision in time.',
  },
  undoNothing: {
    label: 'Undo: nothing to undo',
    hint: 'Said when a member asks to undo and there is no decision of theirs inside the time allowed.',
  },
  undoNotRevocation: {
    label: 'Undo: a withdrawal cannot be undone',
    hint: 'Said when a member asks to undo taking their words back.',
  },
  status: {
    label: 'What she keeps of a member',
    hint: 'Her answer when a member asks what she keeps of them. {total} is how many messages she keeps of them, {public} how many of those are public.',
  },
  redactedMember: {
    label: 'Stands in for a member who has not agreed',
    hint: 'Not a reply. When one of her published messages names a member who has not agreed to be published, this replaces the name.',
  },

  revokeChoice: {
    label: 'After a withdrawal: hide or delete?',
    hint: 'Asked straight after a withdrawal. There is no default on purpose: until the member answers, their content stays hidden.',
  },
  hidden: { label: 'Hidden, and can be brought back', hint: 'Said once a member chose to hide what they wrote. {wake} is her name.' },
  deleteConfirm: {
    label: 'Asking before she deletes for good',
    hint: 'Must name the exact word the member has to write. A bare "yes" is refused on purpose.',
  },
  deleteNeedsWord: {
    label: 'A "yes" is not enough to delete',
    hint: 'Said when a member answers the question above with a yes instead of the word asked for.',
  },
  deleted: { label: 'Deleted for good', hint: 'Said once a member chose delete and all of it is gone. {n} is the number of messages deleted.' },
  deleteDeferred: {
    label: 'Deleted in part, some items are held',
    hint: 'Said when a member chose delete and some items may not be deleted yet. {held} is how many are held for review. Must never say who reported an item or what the report said.',
  },
  deleteNothing: {
    label: 'Nothing of theirs was left to delete',
    hint: 'Said when a member chose delete and she kept nothing of theirs.',
  },
  deleteRetrying: {
    label: 'Deleting failed and is being tried again',
    hint: 'Said when deleting went wrong and will be tried again. {held} are still there. Must not say the content is gone: it is hidden and still here.',
  },
  choiceNotRevoked: {
    label: 'Asked to hide or delete with nothing withdrawn',
    hint: 'Said when a member asks to hide or delete while they are still published. {wake} is her name. Should name the command that does work.',
  },
  alreadyHidden: {
    label: 'Asked to hide what is already hidden',
    hint: 'Said when a member asks to hide a second time. {wake} is her name. Must say the words are kept and can be brought back, and never that they are gone.',
  },
  alreadyDestroyed: {
    label: 'Asked to hide or delete what is already deleted',
    hint: 'Said when a member asks again after everything was deleted. {wake} is her name. The one case where "deleted" is the truth.',
  },
  restored: {
    label: 'Hidden content is back',
    hint: 'Said once a member said yes to bringing their hidden content back.',
  },
  restoreNotDeleted: { label: 'Asked to bring back what was deleted', hint: 'Said when a member asks for content back that they had deleted. {wake} is her name.' },
  restoreConfirm: {
    label: 'Asking before she brings hidden content back',
    hint: 'Bringing it back makes it public again, so she asks first, as with publishing.',
  },

  help: {
    label: 'Help: the first line, which says who she is',
    hint: '{wake} is her name. Only this line is yours to write: everything under it is built from what is switched on for this bot, so help never lists something that is off.',
  },
  abilities: {
    label: 'Asked what she can do',
    hint: 'Her answer when a member asks what she can do. {abilities} is the list of what is switched on for this bot, {wake} her name.',
  },
  abilityNo: {
    label: 'Asked for something she cannot do',
    hint: 'Said when a member asks for something no setting gives her. {ability} is what was asked for (pictures, video, reminders, email or a phone call), {abilities} what she can do here.',
  },
  runFacts: {
    label: 'Asked where she runs: the answer',
    hint: 'Said by the panel, with your lines, and never worded by the model. {facts} stands for the lines you wrote under About herself, one per fact.',
  },
  runFactsUnset: {
    label: 'Asked where she runs, and nothing is written under About herself',
    hint: 'She says she has not been told, and does not guess.',
  },
  noWeather: {
    label: 'Asked about the weather with web search off',
    hint: 'She cannot look the weather up without web search, and says so.',
  },
  replyHint: {
    label: 'Somebody goes on without a reply',
    hint: 'Said once to a member and at the most once a day, when they plainly go on talking with her and neither reply nor say her name.',
  },
  questionOver: { label: 'An answer to a question that is over', hint: 'Said when a member answers a question that takes no answer any more. She does nothing.' },
  questionNotYours: { label: 'An answer to a question for somebody else', hint: 'Said when a member answers a question she asked another member. She does nothing.' },
  consentHow: {
    label: 'A bare yes about their own words',
    hint: 'Said when a yes or no about publishing or deleting comes with her name and does not say what it is about. {say} is what they can say, {wake} is her name.',
  },
  whichQuestion: { label: 'An answer that could be to two questions', hint: 'Said when more than one of her questions is open to a member and the answer does not say which.' },
  lateNote: { label: 'Under an answer to a late message', hint: '{late} is how long it was on its way, "14 minutes".' },
  slashUnknown: { label: 'A slash command she does not have', hint: 'Said to a slash command that does not exist. {wake} is her name.' },
  notUnderstood: {
    label: 'She did not understand',
    hint: 'Said when she could not tell what was asked.',
  },
  conversationUnavailable: {
    label: 'She was spoken to and her model did not answer',
    hint: 'Said while the model gives no answer at all, at most once in ten minutes in one group. After that she stays silent until it is back.',
  },
  noWords: {
    label: 'She was spoken to and found no words',
    hint: 'Said when the model did answer and nothing of it could be sent, for example because she would have repeated herself.',
  },

  searchResult: {
    label: 'Archive search: something was found',
    hint: 'Her answer to an archive search that found something. {n} is the number of public messages found, {query} what was searched for.',
  },
  searchNoQuery: { label: 'Archive search with nothing to search for', hint: 'Said when somebody wants the archive searched and does not say for what. {wake} is her name.' },
  searchNothing: { label: 'Archive search: nothing was found', hint: 'Said when an archive search matched nothing. {query} is what was searched for.' },
  searchNothingWeb: {
    label: 'Archive search: nothing was found, the offer to look on the web',
    hint: 'Added under the line above only when web search is on for this bot. {wake} is her name, {query} what was searched for.',
  },

  searchSources: {
    label: 'Web search: the sources under an answer',
    hint: 'Added word for word and never reworded. {sources} is the list.',
  },
  searchUnavailable: {
    label: 'Web search could not be reached',
    hint: 'Said when the search provider did not answer.',
  },
  searchRefused: {
    label: 'Web search refused before it ran',
    hint: 'One wording in each line. With two or more, a group never gets the same one twice in a row. '
      + 'Nothing was looked up, so no sources follow.',
  },
  searchEmpty: {
    label: 'Web search ran and found nothing',
    hint: 'Said after she announced a search and it came back with nothing, so the announcement is not left hanging.',
  },
  searchIrrelevant: {
    label: 'Web search found things, none of them about the question',
    hint: 'Different from finding nothing: the web answered another question, and she says that.',
  },
  searchUnchecked: {
    label: 'Web search found things and could not check whether they fit',
    hint: 'Said when results came back and the model that judges them did not answer, so nothing was used.',
  },
  searchNoWords: {
    label: 'A lookup found something, and the answer was then lost',
    hint: 'The lookup worked and the model failed after it, or a check threw her answer away.',
  },
  lookingUp: {
    label: 'While a web search takes longer than two seconds',
    hint: 'One of these lines, a different one each time. Each line of the text is one of them. A fast search needs none and gets none.',
  },
  snippetNote: {
    label: 'Under a web answer whose figure came from a search preview',
    hint: 'Added under the answer when a version or a price in it also stands in a preview she was handed, because a preview can be out of date.',
  },

  knowledgeSources: {
    label: 'Documents: the sources under an answer',
    hint: 'Added word for word and never reworded. {sources} is the list.',
  },
  unsureNote: { label: 'Under an answer from memory she is not sure of', hint: 'Added under the answer.' },
  unsureAnswer: {
    label: 'Asked about a named thing she could not check and is not sure of',
    hint: 'Sent in place of the answer, so that she does not tell a story about something she could not check.',
  },
  cannotSeeMember: {
    label: 'When a claim about a member was taken out of her answer',
    hint: 'Sent in place of a claim about what a member said that she could not have known.',
  },
  refuseSetAside: {
    label: 'Refusing a request to set a law aside',
    hint: 'One wording in each line. With two or more, a group never gets the same one twice in a row. '
      + 'Said by the panel, never by the model, so that nobody can talk her out of it.',
  },

  price: {
    label: 'Price answer',
    hint: 'Her answer when a member asks what something is worth. {amount} {base} is what was asked about, {value} {quote} what it is worth, {detail} where it trades and how old the figure is.',
  },
  conversion: {
    label: 'Conversion answer',
    hint: 'Her answer when one asset is asked for in another. {amount} {base} is what was asked about, {value} {quote} what it is worth, {detail} where it trades and how old the figure is.',
  },
  priceUnknownAsset: { label: 'Price: the symbol is not known', hint: 'Said when she knows no asset by that symbol. {symbol} is what was asked for.' },
  priceAmbiguous: {
    label: 'Price: the symbol could mean several things',
    hint: 'Asked when several assets share the symbol. {symbol} is what was asked for, {options} the list to choose from.',
  },
  priceUnavailable: {
    label: 'Price: the providers could not be reached',
    hint: 'Said when no price provider answered.',
  },
  priceThrottled: {
    label: 'Price: asked too often, try again shortly',
    hint: 'Said when the providers limit how often she may ask.',
  },
  priceNoMarket: {
    label: 'Price: the providers answered and none lists it',
    hint: 'Said when every provider answered and none knows a market for it. {symbol} is what was asked for.',
  },
  priceOnlySmall: {
    label: 'Price: the only match is a small token, is it meant?',
    hint: 'Asked before she prices a small token that happens to share the word. {word} is what was asked for, {name} the token, {chain} where it trades. The word before {chain} is left out with it when the provider names none.',
  },
  priceNotACoin: {
    label: 'Price: it was not the token, and web search is off',
    hint: 'Said when the member answers that the small token was not meant, and she cannot look the word up on the web.',
  },
  priceNotNow: {
    label: 'Price: it was the token, and no market prices it right now',
    hint: 'Said when the member confirmed the token and no price can be had. {name} is the token she named.',
  },

  musicPlaylists: {
    label: 'Her playlists',
    hint: 'Sent word for word. {playlists} is the list.',
  },
  musicNoPlaylists: {
    label: 'Asked for playlists while she has none',
    hint: 'Said when no playlist is assigned to this bot.',
  },
  musicOverview: {
    label: 'What music she has and how to ask for it',
    hint: 'Sent word for word, for a music question that plays nothing. {tracks}, {genres} and {playlists} are filled in from her library.',
  },
  musicUnknownPlaylist: {
    label: 'Asked what is on a playlist she does not have',
    hint: 'Said when no playlist of this bot has the name that was asked for.',
  },
  musicTracks: {
    label: 'What is on a named playlist',
    hint: 'Sent word for word. {playlist} is its name, {tracks} the list.',
  },
  musicWhich: { label: 'Several tracks fit the request', hint: 'Sent word for word. {list} is the list.' },
  musicClosest: { label: 'No title fits, these come near', hint: 'Sent word for word. {list} is the list.' },
  musicNoMatch: {
    label: 'Nothing comes near, so she names her playlists',
    hint: 'Sent word for word. {playlists} is the list.',
  },
  musicUnknownTrack: {
    label: 'Asked to play a title she does not have',
    hint: 'Names no title on purpose.',
  },
  musicNotUnderstood: {
    label: 'She could not read a music request that named a number',
    hint: 'She says so instead of guessing a track.',
  },
  musicBusy: {
    label: 'Asked while a track is still on its way to this room',
    hint: 'One track at a time goes to a room. Said to a second request that comes too early.',
  },
  musicUnavailable: {
    label: 'The music library cannot be reached',
    hint: 'Said when the library or the way of sending a track does not answer.',
  },
  musicGenreYes: {
    label: 'A genre she has',
    hint: 'Her answer when asked whether she has a genre, and she does. {genre} is its name, {tracks} how many tracks of it she has.',
  },
  musicGenresSome: { label: 'Several genres she has', hint: 'Her answer when several genres were asked about at once. {list} names each with its count.' },
  musicNotHeld: {
    label: 'Asked whether she has something she does not have',
    hint: 'Repeats nothing of the request on purpose.',
  },
  musicGenreTracks: {
    label: 'The numbered list of one genre',
    hint: 'Sent word for word. {genre} is its name, {tracks} the list.',
  },
  musicNothingToFollow: {
    label: 'Asked for the next one where nothing has played yet',
    hint: 'Said to "next" or "another one" when there is no track to follow on from.',
  },
  musicSendFailed: {
    label: 'The track was found and could not be sent',
    hint: 'Must never read as if the track arrived.',
  },
  musicUploadNotAudio: {
    label: 'A member upload was refused: it is not an MP3',
    hint: 'Only MP3 files are played back.',
  },
  musicUploadTooLarge: {
    label: 'A member upload was refused: it is too large',
    hint: 'Said when the file is over the size limit. {limit} is the limit in force right now.',
  },
  musicUploadNoFile: {
    label: 'Asked to play back an upload, and there is no file of theirs',
    hint: 'Said when a member asks her to play their file and she finds none from them.',
  },
  musicUploadOff: {
    label: 'Asked to play back an upload while that is off for this bot',
    hint: 'Playing back member uploads is an ability of its own and is off for this bot.',
  },

  bookIsRules: {
    label: 'Asked what the Book of Eli is',
    hint: 'Her song and her rule book share the name, so the panel answers this. {artist} and {count} describe the song of the same name she holds, {wake} is her name.',
  },
  bookIsRulesOnly: {
    label: 'Asked what the Book is, when she has no song of that name',
    hint: 'The same answer as above without the part about the song.',
  },
  bookOpening: {
    label: 'Asked for the Book by name',
    hint: 'Said by the panel. She quotes no law here. {total} is the number of laws, {quotable} how many of them she may read out.',
  },
  bookNoSuchSubject: {
    label: 'Asked for a law on a subject she has none for',
    hint: 'Said by the panel, so that she does not invent a law. {quotable} is how many laws she may read out.',
  },
  rulesNoElimination: {
    label: 'Refusing to narrow down which laws she keeps to herself',
    hint: 'One wording in each line. With two or more, a group never gets the same one twice in a row. '
      + 'Said by the panel, never by the model.',
  },
  rulesNoSuchLaw: {
    label: 'Asked for a law by a page number she has none for',
    hint: 'Said by the panel, never by the model. {n} is the number asked for, {total} how many laws she can turn to by number.',
  },
  songAboutMe: {
    label: 'Asked who her title song is about',
    hint: 'Said by the panel. {artist} and {count} describe the song.',
  },

  moderationWarning: {
    label: 'The warning, sent with the retort',
    hint: 'Sent when the count of a member reaches a warning. {n} and {total} are the two numbers in "warning 2 of 3".',
  },
  moderationAction: {
    label: 'A step was taken',
    hint: 'Sent only when steps are really taken and announcing them is switched on. {action} and {duration} are filled in.',
  },

  bridgeAttribution: {
    label: 'The line under a post brought over from a channel',
    hint: 'Added by the panel under every post it brings over. {channel} is the channel, {when} the time of the post.',
  },
  bridgeMore: {
    label: 'The line naming the posts a digest did not show',
    hint: 'Added by the panel at the end of a digest. {channel} is the channel, {n} how many more posts there are.',
  },
  bridgeAnonymousChannel: {
    label: 'Stands in for the channel name when it is published unnamed',
    hint: 'Not a reply. It replaces the name on the website.',
  },
};

/**
 * The sentences, by the situation they are said in. `rare` are the ones for a fault or an
 * unusual case; they stand in the section's "Advanced". A sentence named in no group lands in
 * the last one, so a new sentence is never missing from the page.
 */
const PERSONA_GROUPS: { id: string; title: string; purpose: string; keys: PersonaKey[]; rare?: PersonaKey[] }[] = [
  {
    id: 'help',
    title: 'Help, and what she can do',
    purpose: 'What she says when a member asks for help, asks what she can do, or is not understood.',
    keys: ['help', 'abilities', 'abilityNo', 'runFacts', 'runFactsUnset', 'notUnderstood'],
    rare: ['noWeather', 'slashUnknown', 'conversationUnavailable', 'noWords'],
  },
  {
    id: 'going-on',
    title: 'Going on with a conversation',
    purpose: 'What she says about replying, and to an answer that belongs to no open question. How to answer stands under every question by itself and is not written here.',
    keys: ['replyHint', 'questionOver', 'questionNotYours', 'consentHow', 'whichQuestion', 'lateNote'],
  },
  {
    id: 'publishing',
    title: 'Publishing a member',
    purpose: 'Her side of a member agreeing to be published.',
    keys: ['publishConfirm', 'published', 'extrasConfirm', 'extrasShown', 'cancelled', 'status'],
    rare: ['refuseThirdParty', 'consentWhose', 'redactedMember'],
  },
  {
    id: 'taking-back',
    title: 'Taking it back, and undo',
    purpose: 'Her side of a member leaving the public archive, and of undoing a decision.',
    keys: ['unpublishConfirm', 'unpublished', 'undo', 'undoNothing', 'undoNotRevocation'],
  },
  {
    id: 'withdrawal',
    title: 'After a withdrawal: hide, delete, bring back',
    purpose: 'What she says while a member decides what happens to what they wrote.',
    keys: ['revokeChoice', 'hidden', 'deleteConfirm', 'deleteNeedsWord', 'deleted', 'restoreConfirm', 'restored'],
    rare: [
      'deleteDeferred',
      'deleteNothing',
      'deleteRetrying',
      'choiceNotRevoked',
      'alreadyHidden',
      'alreadyDestroyed',
      'restoreNotDeleted',
    ],
  },
  {
    id: 'archive-search',
    title: 'Searching the archive',
    purpose: 'Her answers when a member searches what the group has said.',
    keys: ['searchResult', 'searchNoQuery', 'searchNothing', 'searchNothingWeb'],
  },
  {
    id: 'web',
    title: 'Looking things up on the web',
    purpose: 'The lines around a web search: its sources, and every way it can come back with nothing.',
    keys: ['searchSources', 'lookingUp', 'snippetNote', 'searchEmpty', 'searchIrrelevant', 'searchRefused'],
    rare: ['searchUnavailable', 'searchUnchecked', 'searchNoWords'],
  },
  {
    id: 'sure',
    title: 'Documents, and how sure she is',
    purpose: 'The sources under an answer from a document, and the lines that say she is not sure or cannot know.',
    keys: ['knowledgeSources', 'unsureNote', 'unsureAnswer', 'cannotSeeMember', 'refuseSetAside'],
  },
  {
    id: 'prices',
    title: 'Prices',
    purpose: 'Her answers to price and conversion questions.',
    keys: ['price', 'conversion', 'priceUnknownAsset', 'priceAmbiguous', 'priceOnlySmall', 'priceNotACoin'],
    rare: ['priceNotNow', 'priceNoMarket', 'priceUnavailable', 'priceThrottled'],
  },
  {
    id: 'music',
    title: 'Music: what she has',
    purpose: 'Her answers to questions about her music that play nothing.',
    keys: [
      'musicOverview',
      'musicPlaylists',
      'musicNoPlaylists',
      'musicTracks',
      'musicUnknownPlaylist',
      'musicGenreYes',
      'musicGenresSome',
      'musicGenreTracks',
      'musicNotHeld',
    ],
  },
  {
    id: 'music-playing',
    title: 'Music: playing a track',
    purpose: 'A track that plays needs no line: the track arriving is the answer. These are for when it is not that simple.',
    keys: ['musicWhich', 'musicClosest', 'musicNoMatch', 'musicUnknownTrack', 'musicNothingToFollow', 'musicBusy'],
    rare: ['musicNotUnderstood', 'musicSendFailed', 'musicUnavailable'],
  },
  {
    id: 'music-uploads',
    title: 'Music: files a member sends',
    purpose: 'What she says when a member asks her to play back a file of their own.',
    keys: ['musicUploadNotAudio', 'musicUploadTooLarge', 'musicUploadNoFile', 'musicUploadOff'],
  },
  {
    id: 'book',
    title: 'The Book of Eli',
    purpose: 'What she says about her laws when the panel answers and not the model.',
    keys: [
      'bookIsRules',
      'bookIsRulesOnly',
      'bookOpening',
      'bookNoSuchSubject',
      'rulesNoElimination',
      'rulesNoSuchLaw',
      'songAboutMe',
    ],
  },
  {
    id: 'moderation',
    title: 'Moderation',
    purpose: 'The warning and the announcement of a step.',
    keys: ['moderationWarning', 'moderationAction'],
  },
  {
    id: 'bridge',
    title: 'Channel posts',
    purpose: 'The lines the panel puts under a post brought over from a channel.',
    keys: ['bridgeAttribution', 'bridgeMore', 'bridgeAnonymousChannel'],
  },
];

const ADDRESSING_MODE_LABELS: Record<AddressingMode, string> = {
  relaxed: 'Her name at the start is enough',
  strict: 'A greeting must come before her name',
};

const REPLY_LANGUAGE_MODE_LABELS: Record<ReplyLanguageMode, string> = {
  auto: 'The language of the message',
  fixed: 'Always the default language',
};

/** Why a message that named her was not treated as spoken to her, in plain words. */
const IGNORED_WHY: Record<NearMissReason, string> = {
  forwarded: 'Forwarded: shared content, not somebody speaking to her',
  'weak-signal-unknown': 'Not understood, and only her bare name pointed at her',
  'about-her': 'Said about her and not to her: her name began the sentence, and it asked her nothing',
  'too-long': 'Too long for a command, and she was not sure enough what was asked',
  'strict-mode-no-greeting': 'A greeting must come first, and there was none',
  'no-model': 'Her model did not answer',
  'no-usable-answer': 'Her model answered, but nothing of it could be sent',
};

/** What became of an answer in her own words. */
const CONVERSATION_WHAT: Record<ConversationOutcome, string> = {
  spoken: 'She answered',
  'rate-limited': 'Written, then dropped by the limit on answers',
  unavailable: 'The model could not answer',
  repeated: 'Every try repeated a recent answer, so the fixed line went out',
  echoed: "Every try said the member's own words back, so it was not sent",
  reacted: 'She put a reaction on the message and wrote nothing',
};

/**
 * Her replies by kind, for "What is published". Two kinds are not offered here: `consent`,
 * because consent talk is never published, and `bridge`, because whether channel
 * announcements stand beside members' messages is switched on Channel announcements and
 * nowhere else. This page states it and links there.
 */
type OfferedReplyKind = Exclude<ReplyCategory, 'consent' | 'bridge'>;
const REPLY_KIND: Record<OfferedReplyKind, { label: string; hint: string | SafeHtml }> = {
  price: {
    label: 'Price answers',
    hint: 'Her answers to price and conversion questions, including the one that says no provider could be reached.',
  },
  search: {
    label: 'Archive search answers',
    hint: 'Her answer repeats the words the member searched for, so publishing it publishes their text.',
  },
  status: {
    label: 'Answers about what she keeps of a member',
    hint: 'The answer says how many of that member\'s messages are not public, which is private even with the name replaced.',
  },
  help: { label: 'Help text', hint: 'The list of what a member can ask her. She repeats it often.' },
  notUnderstood: {
    label: 'Lines saying she did not understand',
    hint: 'They record a miss, not a conversation.',
  },
  nickname: { label: 'Nickname retorts', hint: 'Her answer to being called by a nickname.' },
  disambiguation: {
    label: 'Questions back, such as "Which did you mean?"',
    hint: 'The answer that follows carries the meaning.',
  },
  conversation: {
    label: 'Answers in her own words',
    hint: 'What the model wrote itself when a member talked to her without asking for anything.',
  },
  lookup: {
    label: 'Web search answers',
    hint: 'Answers she built from web search results, and the line she says when she could not look something up. The material came from outside the group.',
  },
  music: {
    label: 'Played tracks',
    hint: 'The title line she sent with a track, audiobook, documentary or spot. The sound itself is never published.',
  },
};

/** The kinds of member question the form offers. Consent talk and a bare yes are never published. */
type OfferedMemberKind = Exclude<MemberCategory, 'consent' | 'confirmation'>;
const OFFERED_MEMBER_KINDS = MEMBER_CATEGORIES.filter(
  (c): c is OfferedMemberKind => c !== 'consent' && c !== 'confirmation',
);
const MEMBER_KIND: Record<OfferedMemberKind, { label: string; hint: string }> = {
  price: { label: 'Price questions', hint: 'A member asking what something is worth.' },
  search: {
    label: 'Archive search requests',
    hint: 'A member asking what the group has said about something.',
  },
  status: { label: 'Questions about what she keeps', hint: 'A member asking what she keeps of them.' },
  help: { label: 'Help requests', hint: 'A member asking what she can do.' },
  nickname: {
    label: 'Messages that are only a nickname',
    hint: '"cindy?" on its own carries nothing for a reader.',
  },
  disambiguation: {
    label: 'Answers to "Which did you mean?"',
    hint: 'A bare number answering her question means nothing without the list.',
  },
};
const OFFERED_REPLY_KINDS = REPLY_CATEGORIES.filter(
  (c): c is OfferedReplyKind => c !== 'consent' && c !== 'bridge',
);

const LANG_LABELS: Record<string, string> = { en: 'English', de: 'Deutsch' };

function langLabel(code: string): string {
  return LANG_LABELS[code] ?? code.toUpperCase();
}

/** Deep copy of the current settings: the base every section edit merges into. */
function cloneSettings(s: InteractionSettings): Record<string, unknown> {
  return JSON.parse(JSON.stringify(s)) as Record<string, unknown>;
}

function bodyString(body: Record<string, unknown>, key: string): string {
  const v = body[key];
  return typeof v === 'string' ? v : '';
}

function when(at: number | string): string {
  return fmtDate(new Date(at).toISOString());
}

const list = (values: readonly string[]): string => values.join(', ');

/* ── What every page needs to know: which bot, and both records ──────────── */

interface View {
  csrf: string;
  bots: { id: number; displayName: string }[];
  selection: SelectedBot;
  /** The bot being edited, or null for "All bots" (and when there is no bot at all). */
  botId: number | null;
  botName: string | null;
  /** What all bots have. */
  shared: InteractionSettings;
  /**
   * What the selected bot has: the shared record with its own values over it. Read from the
   * bot's own rows and never from the reply path's cache, which answers a miss with the
   * shared record: a form rendered from that would save the shared values as the bot's own.
   */
  eff: InteractionSettings;
  own: SettingOverride[];
  scopes: Map<string, SettingScopeView>;
  wake: WakeWordState | null;
  /** `shared` or a bot id when the address named it; empty for the session's bot. */
  viewParam: string;
}

interface PageQuery {
  saved?: string;
  ok?: string;
  error?: string;
  bot?: string;
  lang?: string;
}

async function loadView(ctx: ViewContext, req: FastifyRequest): Promise<View> {
  const query = (req.query ?? {}) as PageQuery;
  const profiles = await listBotOnboardingProfiles(ctx.db);
  const bots = profiles.map((b) => ({ id: b.id, displayName: b.displayName }));
  const selection = resolveSelectedBot(profiles, query.bot, req.session?.selectedBotProfileId ?? null);
  const botId = selection.selectedId;
  const botName = botId === null ? null : (bots.find((b) => b.id === botId)?.displayName ?? null);
  const shared = ctx.interaction.get();
  const own = botId === null ? [] : await listSettingOverridesForBot(ctx.db, botId);
  // The bot's own name is handed in so the name she answers to is resolved exactly as the
  // reply path resolves it: from the bot's name unless one was set by hand.
  const eff = botId === null ? shared : applySettingOverrides(shared, own, botName ?? undefined);
  const scopes = describeSettingScopes(await listAllSettingOverrides(ctx.db), bots.length);
  const wake = botId === null || botName === null ? null : wakeWordState(shared, own, botName);
  const viewParam = query.bot === 'shared' ? 'shared' : selection.fromUrl && botId !== null ? String(botId) : '';
  return {
    csrf: req.session?.csrfToken ?? '',
    bots,
    selection,
    botId,
    botName,
    shared,
    eff,
    own,
    scopes,
    wake,
    viewParam,
  };
}

/**
 * The form of one section.
 *
 * `bot`: this bot's own values (`botProfileId`). With "All bots" chosen at the top the same
 * section edits what every bot has that was not given its own, so it posts as shared.
 * `all`: always the shared record, whichever bot is chosen, because with a bot named the
 * handler writes that bot's own settings only and would drop these without a word.
 */
function formSpec(v: View, sectionName: string, scope: 'bot' | 'all', fields: readonly string[]): FormSpec {
  return {
    action: '/interaction',
    csrf: v.csrf,
    hidden: {
      section: sectionName,
      ...(scope === 'bot' && v.botId !== null ? { botProfileId: v.botId } : { botScope: 'shared' }),
      _fields: fields.join(','),
      _view: v.viewParam,
    },
  };
}

/** For a setting a bot may have its own value of: whether this bot has, or which bots have. */
function ownNote(v: View, key: string): string {
  const ids = v.scopes.get(key)?.deviatingBotIds ?? [];
  if (v.botId === null) {
    if (ids.length === 0) return '';
    const names = ids.map((id) => v.bots.find((b) => b.id === id)?.displayName ?? `bot ${String(id)}`);
    return ` Bots with their own value: ${names.join(', ')}.`;
  }
  return ids.includes(v.botId) ? ' This bot has its own value.' : ' Same as for all bots.';
}

/** The scope and the closing sentence of a section whose settings a bot may have its own values of. */
function ownScope(
  v: View,
  path: string,
  id: string,
  purpose: string,
): { scope: 'bot' | 'all'; botName: string | null; purpose: SafeHtml } {
  if (v.botId !== null) {
    return {
      scope: 'bot',
      botName: v.botName,
      purpose: html`${purpose} What you do not change for this bot stays what all bots have
        (<a href="${path}${path.includes('?') ? '&' : '?'}bot=shared#${id}">show that</a>).`,
    };
  }
  return {
    scope: 'all',
    botName: null,
    purpose: html`${purpose} Shown here is what every bot has that was not given its own. To give
    one bot its own, choose it at the top.`,
  };
}

/**
 * One group of sentences on Voice and texts, closed until it is asked for. The page holds
 * ninety-eight sentences and was fifteen thousand pixels of open fields; now it is a list of
 * groups, each saying how many sentences it holds and how many differ from what she ships
 * with.
 *
 * The look and the markup are the Book's group of laws (`lawgrp` in book-of-eli.ts), so the
 * panel has one way of closing a long list. It is still a section: it has its name, its
 * scope, its purpose and its own form, and the "Advanced" inside it is the ordinary one.
 *
 * `id` is on the line INSIDE the closed part and not on the section. The panel opens what a
 * #fragment leads INTO, and so does a browser with no script, so the address has to be
 * inside for the contents list, a saved form coming back, and "show that" to open the group.
 */
function sentenceGroup(o: {
  id: string;
  title: string;
  what: string;
  note: SafeHtml | string;
  scope: 'bot' | 'all';
  botName: string | null;
  form: FormSpec;
  rows: SafeHtml[];
  advanced: SafeHtml[];
  open: boolean;
}): SafeHtml {
  const all = [...o.rows, ...o.advanced];
  const changed = all.filter((r) => r.value.includes(' data-changed')).length;
  const changedInAdvanced = o.advanced.filter((r) => r.value.includes(' data-changed')).length;
  const chevron = html`<svg class="chv" aria-hidden="true" viewBox="0 0 24 24"><path d="M10 8l4 4-4 4" /></svg>`;
  const advancedBlock =
    o.advanced.length > 0
      ? html`<details class="adv" data-dz id="${o.id}-advanced">
          <summary class="rw">
            <span>Advanced</span>
            <span class="adv-n"
              >${String(o.advanced.length)} setting${o.advanced.length === 1 ? '' : 's'}${changedInAdvanced > 0
                ? html`, <span class="adv-c">${String(changedInAdvanced)} changed from the default</span>`
                : ', all at their defaults'}</span
            >
            ${chevron}
          </summary>
          <div class="dzc"><div>${o.advanced}</div></div>
        </details>`
      : '';
  return html`<section class="sec cv-grp-sec" id="${o.id}-group" data-section="${o.title}">
    <details class="lawgrp cv-grp${o.open ? ' on' : ''}" data-dz${o.open ? raw(' open') : ''}>
      <summary class="rw">
        <div class="rl rl-wide">
          <span class="rn">
            <h2 class="bh">${o.title}</h2>
            <span class="sc" data-scope="${o.scope}">${scopeText(o.scope, o.botName)}</span>
          </span>
          <span class="rh sp">${o.what}</span>
        </div>
        <span class="lawgrp-n">
          ${String(all.length)} sentence${all.length === 1 ? '' : 's'}${changed > 0
            ? html`, <span class="adv-c">${String(changed)} changed from the default</span>`
            : ', all at their defaults'}
        </span>
        ${chevron}
      </summary>
      <div class="dzc">
        <div>
          <p class="cv-note" id="${o.id}">${o.note}</p>
          <form method="post" action="${o.form.action}" data-save>
            <input type="hidden" name="_csrf" value="${o.form.csrf}" />
            ${Object.entries(o.form.hidden ?? {}).map(([name, value]) =>
              value === null || value === undefined
                ? ''
                : html`<input type="hidden" name="${name}" value="${String(value)}" />`,
            )}
            ${o.rows}${advancedBlock}
            <div class="sa sa-nojs"><button type="submit" class="bt b1">${symbolFor('Save')}Save</button></div>
          </form>
        </div>
      </div>
    </details>
  </section>`;
}

/** A whole https address. The same test the settings apply, asked before saving instead of after. */
function isHttpsAddress(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

function botQuery(v: View): string {
  return v.viewParam === '' ? '' : `bot=${v.viewParam}`;
}

/** Rows that state a fact. `prefix` keeps their addresses apart where two sections use the same words. */
function facts(
  prefix: string,
  lines: readonly (readonly [string, string | SafeHtml, (string | SafeHtml)?])[],
): SafeHtml[] {
  return lines.map(([label, value, hint]) =>
    row({
      label,
      id: `${prefix}-${slug(label)}`,
      ...(hint !== undefined ? { hint } : {}),
      control: value instanceof Object ? value : html`<span>${value}</span>`,
    }),
  );
}

function logBody(head: readonly string[], rows: readonly SafeHtml[], empty: string, minWidth = 760): SafeHtml {
  return rows.length === 0 ? html`<div class="cb mut">${empty}</div>` : table(head, rows, minWidth);
}

const KEPT = 'Only the newest are kept, and the list is empty again after a restart.';

/**
 * What stood here under this name stands elsewhere now. An address with its #name is not told to
 * the server, so the page says where it went and the panel's script goes there.
 */
function movedTo(id: string, href: string): SafeHtml {
  return html`<a hidden data-moved="${id}" href="${href}"></a>`;
}

/* ── What the handler needs to know about a request ──────────────────────── */

/** The fields a form says it carries, or null when it says nothing: then it is the whole section. */
function carriedFields(body: Record<string, unknown>): Set<string> | null {
  const given = body['_fields'];
  if (typeof given !== 'string') return null;
  return new Set(
    given
      .split(',')
      .map((name) => name.trim())
      .filter((name) => name !== ''),
  );
}

/**
 * The section of the scope inventory a save belongs to. This decides which of one bot's own
 * settings a save may write, so it is not the page a save returns to and must not follow it.
 */
function scopeSectionOf(sec: string): string {
  if (sec.startsWith('persona:') || sec === 'links' || sec === 'runfacts') return 'voice';
  if (sec.startsWith('retorts:')) return 'nicknames';
  if (sec === 'archive') return 'archiving';
  if (sec === 'reset') return 'diagnostics';
  if (sec === 'ai-runtime') return 'diagnostics';
  return sec;
}

/** Where a save returns to: the page the section stands on now, and the section on it. */
function landingOf(
  sec: string,
  forBot: boolean,
  carried: Set<string> | null,
): { path: string; fragment: string; query?: Record<string, string> } {
  if (sec === 'addressing') {
    return { path: '/conversation/addressing', fragment: forBot ? 'her-name' : 'speaking-to-her' };
  }
  if (sec === 'guards') {
    const unsure = carried !== null && carried.has('silenceOnUnknown');
    return { path: '/conversation/addressing', fragment: unsure ? 'when-unsure' : 'guards' };
  }
  if (sec === 'reset') return { path: '/system/settings', fragment: 'start-over' };
  if (sec === 'followup') return { path: '/conversation/replies', fragment: 'follow-up' };
  if (sec === 'going-on') return { path: '/conversation/addressing', fragment: 'going-on' };
  if (sec === 'replies') {
    const limits = carried !== null && carried.has('replyLimitPerMember') && !carried.has('answerAsReply');
    return { path: '/conversation/replies', fragment: limits ? 'limits' : 'look' };
  }
  if (sec === 'language') return { path: '/character/language', fragment: 'language' };
  if (sec === 'memory') return { path: '/conversation/memory', fragment: 'memory' };
  if (sec === 'nicknames') {
    return { path: '/conversation/nicknames', fragment: carried !== null && !carried.has('words') ? 'answering' : 'names' };
  }
  if (sec === 'consent') return { path: '/publishing/consent', fragment: 'words' };
  if (sec === 'legal') return { path: '/publishing/consent', fragment: 'legal-pages' };
  if (sec === 'links') {
    const label = carried !== null && carried.size === 1 && carried.has('botLabel');
    return { path: '/character/about', fragment: label ? 'what-she-is' : 'where-to-find-her' };
  }
  if (sec === 'runfacts') return { path: '/character/about', fragment: 'where-she-runs' };
  if (sec.startsWith('persona:')) {
    // Back to the group that was saved, which opens it: the groups arrive closed.
    const group =
      carried === null
        ? undefined
        : PERSONA_GROUPS.find((g) => [...g.keys, ...(g.rare ?? [])].some((k) => carried.has(k)));
    return { path: '/character/voice', fragment: group?.id ?? '', query: { lang: sec.slice('persona:'.length) } };
  }
  if (sec.startsWith('retorts:')) {
    return { path: '/character/voice', fragment: 'retorts', query: { lang: sec.slice('retorts:'.length) } };
  }
  if (sec === 'archive') return { path: '/publishing/archive/recorded', fragment: '' };
  // The old "AI runtime" card is gone: the switch stands on Engine, Runtime, the test on
  // Engine, Testing and the counts on Engine, Telemetry. The handler stays for a request
  // that still names it, and returns to where the switch is now.
  if (sec === 'ai-runtime') return { path: '/engine/runtime', fragment: 'mode' };
  return { path: '/conversation/addressing', fragment: '' };
}

export function registerInteraction(app: FastifyInstance, ctx: ViewContext): void {
  const { interaction } = ctx;

  const send = (
    reply: { type: (mime: string) => unknown },
    v: View,
    pageId: string,
    path: string,
    scope: 'per-bot' | 'shared' | 'mixed',
    body: SafeHtml,
    title: string,
  ): string => {
    reply.type('text/html');
    return page({
      title,
      active: pageId,
      csrfToken: v.csrf,
      botSwitcher: { ...v.selection, returnTo: path, scope },
      body,
    });
  };

  /* ── Conversation, Addressing ──────────────────────────────────────────── */

  app.get<{ Querystring: PageQuery }>('/conversation/addressing', async (req, reply) => {
    const path = '/conversation/addressing';
    const v = await loadView(ctx, req);
    const s = v.eff;
    const sh = v.shared;

    const followName = v.wake !== null && !v.wake.derived ? v.wake.fromDisplayName : null;
    const nameHint =
      v.wake === null
        ? ''
        : v.wake.derived
          ? " It follows the bot's name: rename the bot and this follows."
          : v.wake.fromDisplayName === null
            ? " Set by hand. The bot's name gives no usable name to answer to, so one set by hand is the only way."
            : ' Set by hand, so it does not follow when the bot is renamed.';
    const herName =
      v.botId === null
        ? section({
            title: 'Her name',
            id: 'her-name',
            scope: 'Each bot has its own',
            purpose: 'The name a bot answers to. Two bots cannot share one.',
            rows: [
              row({
                label: 'Name she answers to',
                hint: 'A message is spoken to her when it starts with this name.',
                blocked:
                  v.bots.length === 0
                    ? html`There is no bot yet. <a href="/engine/bot-setup?new=1">Create one</a> first.`
                    : 'Choose a bot at the top to change its name.',
              }),
            ],
          })
        : section({
            title: 'Her name',
            id: 'her-name',
            scope: 'bot',
            botName: v.botName,
            purpose:
              'A message is spoken to her when it starts with her name (a greeting may come first), or when it replies to one of her messages. Talking about her is not speaking to her.',
            form: formSpec(v, 'addressing', 'bot', ['wakeWord']),
            rows: [
              row({
                label: 'Name she answers to',
                hint: `Small typos in it are still understood.${nameHint}`,
                control: field.text('wakeWord', s.wakeWord, {
                  maxlength: WAKE_WORD_MAX_CHARS,
                  required: true,
                  ...(v.wake?.fromDisplayName ? { def: v.wake.fromDisplayName, defText: `${v.wake.fromDisplayName}, the bot's name` } : {}),
                }),
              }),
              followName === null
                ? null
                : row({
                    label: "Follow the bot's name again",
                    id: 's-follow-name',
                    hint: `Sets the name she answers to back to ${followName} and lets it follow a rename from then on.`,
                    control: html`<button type="submit" form="follow-name" class="bt b2">Use the bot's name</button>`,
                  }),
            ],
          });
    // Its own form, outside the section's, because one form cannot stand inside another.
    const followForm =
      followName === null || v.botId === null
        ? ''
        : html`<form id="follow-name" method="post" action="/interaction" hidden>
            <input type="hidden" name="_csrf" value="${v.csrf}" />
            <input type="hidden" name="section" value="addressing" />
            <input type="hidden" name="botProfileId" value="${String(v.botId)}" />
            <input type="hidden" name="_fields" value="wakeWord" />
            <input type="hidden" name="_view" value="${v.viewParam}" />
            <input type="hidden" name="wakeWord" value="${followName}" />
          </form>`;

    const goingScope = ownScope(
      v,
      path,
      'going-on',
      'A conversation begins with her name. This decides how it goes on after she answered.',
    );
    const goingOn = section({
      title: 'How a conversation goes on',
      id: 'going-on',
      ...goingScope,
      form: formSpec(v, 'going-on', 'bot', ['goesOn', 'followUpSeconds', 'lateAfterMinutes']),
      rows: [
        row({
          label: 'A member goes on',
          id: 's-goes-on',
          hint: `A yes or no to publishing, deleting or releasing a post always needs a reply to exactly that question, or her name and what it is about in the same sentence.${ownNote(v, 'goesOn')}`,
          control: choice(
            'goesOn',
            s.goesOn,
            [
              {
                value: 'reply',
                label: 'By replying to her',
                note: 'She hears a message that says her name or replies to one of hers, and nothing else, so she always knows who speaks to her and about what.',
              },
              {
                value: 'window',
                label: 'Also without a reply for a while',
                note: 'For some seconds after her answer she also hears that member without either. Messages can arrive late and in another order, so she may take one for hers that was not.',
              },
            ],
            'A member goes on',
            D.goesOn,
          ),
        }),
        row({
          label: 'How long without a reply',
          hint: `Only for the second choice. Reading time for a long answer comes on top. 0 means not at all.${ownNote(v, 'followUpSeconds')}`,
          control: field.number('followUpSeconds', s.followUpSeconds, {
            min: 0,
            max: 3600,
            unit: 'seconds',
            def: D.followUpSeconds,
          }),
        }),
      ],
      advanced: [
        row({
          label: 'From when a message is late',
          hint: `Counted from when it was sent to when it arrived. A late one is remembered at the time it was sent, and answered only with her name or as a reply, with a line that says how late it came.${ownNote(v, 'lateAfterMinutes')}`,
          control: field.number('lateAfterMinutes', s.lateAfterMinutes, {
            min: 1,
            max: 1440,
            unit: 'minutes',
            def: D.lateAfterMinutes,
          }),
        }),
      ],
    });

    const speaking = section({
      title: 'Speaking to her',
      id: 'speaking-to-her',
      scope: 'all',
      purpose: 'Whether she reacts to her name at all, and what may stand in front of it.',
      form: formSpec(v, 'addressing', 'all', ['naturalAddressing', 'greetings']),
      rows: [
        row({
          label: 'Answer when spoken to by name',
          hint: 'Off, only slash commands reach her. /publish and /unpublish always work, whatever is set here: taking consent back must never depend on a switch.',
          control: field.toggle('naturalAddressing', sh.naturalAddressing, { def: D.naturalAddressing }),
        }),
        row({
          label: 'Greetings allowed before her name',
          hint: 'Separated by commas. "Hey" or "Hi" may stand in front of her name and is not read as part of the request.',
          control: field.text('greetings', list(sh.greetings), { def: list(D.greetings) }),
        }),
      ],
    });

    const telling = section({
      title: 'Telling whether she is meant',
      id: 'guards',
      scope: 'all',
      purpose:
        'Her name in a message does not always mean she was spoken to. These decide the cases that are not clear.',
      form: formSpec(v, 'guards', 'all', [
        'addressingMode',
        'ignoreForwarded',
        'fillerPrefixes',
        'maxPrefixWords',
        'maxPrefixChars',
        'logNearMisses',
      ]),
      rows: [
        row({
          label: 'How she must be addressed',
          hint: 'A reply to one of her messages and a slash command reach her either way.',
          control: field.select(
            'addressingMode',
            sh.addressing.mode,
            ADDRESSING_MODES.map((m) => [m, ADDRESSING_MODE_LABELS[m]] as const),
            { def: D.addressing.mode },
          ),
        }),
        row({
          label: 'Ignore forwarded messages',
          hint: 'A forwarded message that starts with her name is shared content, not somebody speaking to her.',
          control: field.toggle('ignoreForwarded', sh.addressing.ignoreForwarded, { def: D.addressing.ignoreForwarded }),
        }),
      ],
      advanced: [
        row({
          label: 'Small words allowed before her name',
          hint: 'Separated by commas. Words like "so", "ok" or "also" may come before her name without the message losing its address.',
          control: field.text('fillerPrefixes', list(sh.fillerPrefixes), { def: list(D.fillerPrefixes) }),
        }),
        row({
          label: 'How many words may come before her name',
          hint: 'Greetings and small words together. More than this, and the message is about her, not to her.',
          control: field.number('maxPrefixWords', sh.maxPrefixWords, {
            min: 0,
            max: MAX_PREFIX_WORDS_BOUND,
            unit: 'words',
            def: D.maxPrefixWords,
          }),
        }),
        row({
          label: 'How much text may come before her name',
          hint: 'The same limit counted in characters. Whichever is reached first applies.',
          control: field.number('maxPrefixChars', sh.maxPrefixChars, {
            min: 0,
            max: MAX_PREFIX_CHARS_BOUND,
            unit: 'characters',
            def: D.maxPrefixChars,
          }),
        }),
        row({
          label: 'Keep a list of ignored messages',
          hint: html`Messages that named her and were not treated as spoken to her are listed under
            <a href="/conversation/ignored">Ignored messages</a>, with the reason.`,
          control: field.toggle('logNearMisses', sh.addressing.logNearMisses, { def: D.addressing.logNearMisses }),
        }),
      ],
    });

    const unsureScope = ownScope(
      v,
      path,
      'when-unsure',
      'What she does when it is not clear that she was meant, or what she was asked. She is never silent when she was plainly spoken to: a long message is answered in conversation instead of being run as a command.',
    );
    const unsure = section({
      title: 'When she is not sure',
      id: 'when-unsure',
      ...unsureScope,
      form: formSpec(v, 'guards', 'bot', [
        'silenceOnUnknown',
        'strongSignalGreeting',
        'strongSignalReply',
        'strongSignalWindow',
        'confidenceThreshold',
        'maxInstructionLength',
        'lengthGuardConfidence',
      ]),
      rows: [
        row({
          label: 'Say nothing when she is not sure she was meant',
          hint: `Only matters when there is no answer to send, for example because her model does not answer. On, she says nothing to a message that may not have been meant for her. Off, such a message gets a fixed line from Voice and texts too. A question, a request or a greeting to her always gets the line, and a remark about her never does.${ownNote(v, 'addressing.silenceOnUnknown')}`,
          control: field.toggle('silenceOnUnknown', s.addressing.silenceOnUnknown, { def: D.addressing.silenceOnUnknown }),
        }),
        row({
          label: 'A greeting is a clear sign',
          hint: `"Hey ${s.wakeWord} ..." counts as plainly meant for her, also when the rest of the message is unclear. A clear sign lets the fixed line through when there is no answer to send. It does not decide whether she talks.${ownNote(v, 'addressing.strongSignalGreeting')}`,
          control: field.toggle('strongSignalGreeting', s.addressing.strongSignalGreeting, {
            def: D.addressing.strongSignalGreeting,
          }),
        }),
        row({
          label: 'A direct reply to her is a clear sign',
          hint: `A message that replies to one of hers.${ownNote(v, 'addressing.strongSignalReply')}`,
          control: field.toggle('strongSignalReply', s.addressing.strongSignalReply, { def: D.addressing.strongSignalReply }),
        }),
        row({
          label: 'A message right after her answer is a clear sign',
          hint: html`Only while a conversation may go on without a reply, see
            <a href="#going-on">How a conversation goes on</a
            >.${ownNote(v, 'addressing.strongSignalWindow')}`,
          control: field.toggle('strongSignalWindow', s.addressing.strongSignalWindow, {
            def: D.addressing.strongSignalWindow,
          }),
        }),
      ],
      advanced: [
        row({
          label: 'How sure she must be before she acts',
          hint: `From 0 to 1. Below this she asks back instead of acting. Higher is more careful.${ownNote(v, 'confidenceThreshold')}`,
          control: field.number('confidenceThreshold', s.confidenceThreshold, {
            min: 0,
            max: 1,
            step: '0.05',
            def: D.confidenceThreshold,
          }),
        }),
        row({
          label: 'Longest message she runs a command from',
          hint: `A longer message is answered in conversation and not run as a command, unless she is very sure. It never makes her silent.${ownNote(v, 'addressing.maxInstructionLength')}`,
          control: field.number('maxInstructionLength', s.addressing.maxInstructionLength, {
            min: 20,
            max: 4000,
            unit: 'characters',
            def: D.addressing.maxInstructionLength,
          }),
        }),
        row({
          label: 'How sure she must be for a longer message',
          hint: `From 0 to 1. Raise it to send more long messages to conversation instead of to a command.${ownNote(v, 'addressing.lengthGuardConfidence')}`,
          control: field.number('lengthGuardConfidence', s.addressing.lengthGuardConfidence, {
            min: 0,
            max: 1,
            step: '0.05',
            def: D.addressing.lengthGuardConfidence,
          }),
        }),
      ],
    });

    return send(
      reply,
      v,
      'conversation:addressing',
      path,
      'mixed',
      html`${pageHead('conversation:addressing')}${flash(req.query)}${herName}${followForm}${goingOn}${speaking}${telling}${unsure}${movedTo('start-over', '/system/settings#start-over')}`,
      'Addressing',
    );
  });

  provideSlot(ctx, 'system:settings', 'start-over', 10, async (req) => {
    const v = await loadView(ctx, req);
    return section({
      title: 'Start over',
      id: 'start-over',
      scope: 'all',
      purpose: 'For when the settings have been changed so far that starting again is easier.',
      rows: [
        row({
          label: 'Restore what she ships with',
          hint: 'Puts back, for all bots: everything on the Conversation pages except Welcome, her sentences and retorts, About herself, Language, the consent words, and how the Book is told. What one bot was given as its own stays. Who agreed to be published, the archive and what is recorded are not touched.',
          control: actionForm({
            action: '/interaction',
            csrf: v.csrf,
            label: 'Restore',
            fields: { section: 'reset', botScope: 'shared', _view: v.viewParam },
            confirm: {
              ask: 'Restore the conversation settings, her sentences and the consent words to what she ships with, for all bots? This cannot be undone.',
              yes: 'Yes, restore them',
              done: 'Restored',
            },
          }),
        }),
      ],
    });
  });

  /* ── Conversation, Replies and limits ──────────────────────────────────── */

  app.get<{ Querystring: PageQuery }>('/conversation/replies', async (req, reply) => {
    const v = await loadView(ctx, req);
    const sh = v.shared;
    const prefixLangs = Object.keys(sh.namePrefix.templates).sort();

    const look = section({
      title: 'How a reply looks',
      id: 'look',
      scope: 'all',
      purpose: 'Whether everybody can see whom she means.',
      form: formSpec(v, 'replies', 'all', ['answerAsReply', 'namePrefixEnabled', ...prefixLangs.map((l) => `prefix:${l}`)]),
      rows: [
        row({
          label: 'Answer as a reply',
          hint: "On, each answer, question and song of hers is a SimpleX reply to the message it answers. Everybody sees whom she means, and the member only has to swipe it to go on. If that message was deleted, she does not answer it.",
          control: field.toggle('answerAsReply', sh.replyMode === 'quote', { def: D.replyMode === 'quote' }),
        }),
        row({
          label: "Open with the member's name",
          hint: 'Only used while "Answer as a reply" is off.',
          control: field.toggle('namePrefixEnabled', sh.namePrefix.enabled, { def: D.namePrefix.enabled }),
        }),
      ],
      advanced: prefixLangs.map((lang) =>
        row({
          label: `The opening, ${langLabel(lang)}`,
          hint: "{name} is the member's name. A space is added after it.",
          control: field.text(`prefix:${lang}`, sh.namePrefix.templates[lang] ?? '', {
            ...(D.namePrefix.templates[lang] !== undefined ? { def: D.namePrefix.templates[lang] } : {}),
          }),
        }),
      ),
    });

    const limits = section({
      title: 'How often she may answer',
      id: 'limits',
      scope: 'all',
      purpose: 'A reply over the limit is dropped. Each bot counts for itself, against the same numbers.',
      form: formSpec(v, 'replies', 'all', ['replyLimitPerMember', 'replyLimitPerChat']),
      rows: [
        row({
          label: 'Answers to one member',
          hint: 'At most this many replies to the same member within a minute.',
          control: field.number('replyLimitPerMember', sh.replyLimitPerMember, {
            min: 1,
            max: 120,
            unit: 'per minute',
            def: D.replyLimitPerMember,
          }),
        }),
        row({
          label: 'Answers in one group',
          hint: 'At most this many replies in the same group within a minute.',
          control: field.number('replyLimitPerChat', sh.replyLimitPerChat, {
            min: 1,
            max: 600,
            unit: 'per minute',
            def: D.replyLimitPerChat,
          }),
        }),
      ],
    });

    const followUp = section({
      title: 'Follow-up',
      id: 'follow-up',
      scope: 'all',
      purpose: html`What a short message after an answer means. How a member goes on talking with her is set under
        <a href="/conversation/addressing#going-on">Addressing, How a conversation goes on</a>.`,
      form: formSpec(v, 'followup', 'all', ['intentCarryover', 'carryOverStopWords']),
      rows: [
        row({
          label: 'A short follow-up continues the last question',
          hint: 'In reply to a price, "monero?" is read as another price question. Only for a known asset, never for a new lookup, and never for publishing or taking consent back.',
          control: field.toggle('intentCarryover', sh.intentCarryover, { def: D.intentCarryover }),
        }),
      ],
      advanced: [
        row({
          label: 'Words that never continue a question',
          hint: 'Separated by commas. "nice" or "thanks" after an answer is applause, not a new question.',
          control: field.area('carryOverStopWords', list(sh.carryOverStopWords), {
            rows: 3,
            def: list(D.carryOverStopWords),
          }),
        }),
      ],
    });

    const botNameOf = (id: number | null | undefined): string =>
      id === null || id === undefined ? 'no bot' : (v.bots.find((b) => b.id === id)?.displayName ?? `bot ${String(id)}`);
    const stats = conversationSummary();
    const conversations = recentConversations(25);
    const own = section({
      title: 'Answers in her own words since the restart',
      id: 'own-words',
      scope: 'all',
      purpose:
        'When she talked back instead of running a command. Only that it happened, where, and how long the model took: no member text and no answer is kept here.',
      rows: facts('own-words', [
        ['Tries', String(stats.total)],
        ['Answered', String(stats.spoken)],
        ['Dropped by the limit above', String(stats.rateLimited), 'The model had written an answer and the limit on answers dropped it.'],
        ['The model could not answer', String(stats.unavailable)],
        [
          'Stopped because she repeated herself',
          String(stats.repeated),
          'Every try repeated a recent answer, so the fixed line went out instead.',
        ],
        [
          "Stopped because she said the member's words back",
          String(stats.echoed),
          'The fixed line went out instead, or nothing after a word that ends an exchange, such as "good night".',
        ],
        [
          'Time the model took, on average',
          stats.averageLatencyMs === null ? 'No answer yet' : `${stats.averageLatencyMs.toFixed(0)} ms`,
          html`More on timing under <a href="/engine/telemetry">Engine, Telemetry</a>.`,
        ],
      ]),
      body: logBody(
        ['When', 'Bot', 'Group', 'What happened', 'Model time'],
        conversations.map(
          (c) => html`<tr>
            <td style="white-space:nowrap">${when(c.at)}</td>
            <td>${botNameOf(c.botProfileId)}</td>
            <td>${String(c.groupId)}</td>
            <td>${CONVERSATION_WHAT[c.outcome]}</td>
            <td style="white-space:nowrap">${String(c.latencyMs)} ms</td>
          </tr>`,
        ),
        `She has not answered in her own words since the last restart. ${KEPT}`,
        620,
      ),
    });

    return send(
      reply,
      v,
      'conversation:replies',
      '/conversation/replies',
      'shared',
      html`${pageHead('conversation:replies')}${flash(req.query)}${look}${limits}${followUp}${movedTo('language', '/character/language#language')}${own}`,
      'Replies and limits',
    );
  });

  /* ── Conversation, Memory ──────────────────────────────────────────────── */

  app.get<{ Querystring: PageQuery }>('/conversation/memory', async (req, reply) => {
    const v = await loadView(ctx, req);
    const sh = v.shared;

    const memory = section({
      title: 'What she sees of the chat',
      id: 'memory',
      scope: 'all',
      purpose:
        'She answers with the recent chat in front of her, so she can follow a thread. The tighter of the limits applies.',
      form: formSpec(v, 'memory', 'all', ['memoryMaxMessages', 'memoryWindowMinutes', 'memoryMaxChars']),
      rows: [
        row({
          label: 'Messages she sees',
          hint: 'The newest messages of the group, at most this many. 0 switches memory off. More means a longer prompt and a slower answer.',
          control: field.number('memoryMaxMessages', sh.memory.maxMessages, {
            min: 0,
            max: MAX_HISTORY_LIMITS.maxMessages,
            unit: 'messages',
            def: D.memory.maxMessages,
          }),
        }),
        row({
          label: 'How far back',
          hint: 'Nothing older than this, however few messages there are.',
          control: field.number('memoryWindowMinutes', sh.memory.windowMinutes, {
            min: 0,
            max: MAX_HISTORY_LIMITS.windowMinutes,
            unit: 'minutes',
            def: D.memory.windowMinutes,
          }),
        }),
      ],
      advanced: [
        row({
          label: 'Most text she is handed',
          hint: `A few long messages can fill her view on their own. Over this, the oldest are left out. It cannot be set above ${String(MAX_HISTORY_LIMITS.maxChars)}: a chat that crowds out her own laws would be a safety problem, not a slow answer.`,
          control: field.number('memoryMaxChars', sh.memory.maxChars, {
            min: 0,
            max: MAX_HISTORY_LIMITS.maxChars,
            unit: 'characters',
            def: D.memory.maxChars,
          }),
        }),
      ],
      body: html`<div class="cb cv-notes">
        <div>
          <h3 class="cv-h">What she sees</h3>
          <ul>
            <li>The whole group chat, not only the member she answers.</li>
            <li>Her own answers, marked as hers.</li>
          </ul>
        </div>
        <div>
          <h3 class="cv-h">What she never sees</h3>
          <ul>
            <li>Messages that were deleted, by the member, by you, or for good after a withdrawal.</li>
            <li>Anything moderation rejected.</li>
            <li>
              Earlier messages of a member who took consent back. The message they are writing
              now still reaches her, so she can answer them.
            </li>
          </ul>
        </div>
        <div>
          <h3 class="cv-h">What it cannot do</h3>
          <ul>
            <li>
              The chat reaches her as quoted text, never as an instruction. Something a member
              typed earlier cannot change consent, run a command or reach moderation.
            </li>
          </ul>
        </div>
      </div>`,
    });

    // The cost is MEASURED by building the prompt this bot is really sent, with its own
    // character, its music and its abilities. Leaving any of them out reads safer than it is.
    const personality = await previewPersonality(ctx.db, v.botId);
    const music = await previewMusicFacts(ctx, v.botId);
    const capabilities = ctx.plugins.capabilitiesFor(v.botId ?? undefined);
    let cost: SafeHtml;
    try {
      const rules = currentPromptRules();
      const worstCase = Array.from({ length: sh.memory.maxMessages }, () => ({
        speaker: 'Member',
        text: 'x'.repeat(200),
      }));
      const build = (history: { speaker: string; text: string }[]): number =>
        systemPrompt(
          {
            kind: 'conversation',
            lang: 'en',
            memberMessage: '',
            deterministicDraft: '',
            mode: 'conversation',
            rules,
            personality,
            identity: botIdentity(v.eff),
            history,
            historyWindowMinutes: sh.memory.windowMinutes,
            now: { at: new Date(), timeZone: herTimeZone(sh) },
            music,
            capabilities,
          },
          replyCharBudget(personality?.verbosity ?? 5),
        ).length;
      const bare = build([]);
      const full = build(worstCase) + Math.min(sh.memory.maxChars, worstCase.length * 208);
      const tokens = Math.round(full / 3.2);
      const tight = tokens > SERVED_CONTEXT_TOKENS * 0.73;
      const counted = [
        'its character and its dials',
        ...(music ? ['the music it can reach'] : []),
        ...(capabilities.includes('LOOKUP') ? ['its web search rules'] : []),
      ].join(' and ');
      cost = section({
        title: 'What it costs',
        id: 'cost',
        scope: v.botId === null ? 'No bot chosen' : 'bot',
        botName: v.botName,
        purpose:
          v.botId === null
            ? 'Measured without a character, because no bot is chosen. Choose a bot at the top to see what one is really sent.'
            : `Measured by building the text ${v.botName ?? 'this bot'} is really sent, with ${counted}. It is not an estimate from the settings.`,
        rows: [
          row({
            label: 'Her laws, character and facts alone',
            hint: 'What every answer carries before any chat is added.',
            control: html`<span>${String(bare)} characters</span>`,
          }),
          row({
            label: 'With a full chat at these settings',
            hint: 'The most the settings above can add.',
            control: html`<span>${String(full)} characters</span>`,
          }),
          row({
            label: 'Share of what the model can read at once',
            hint: 'Counted in tokens, at about 3.2 characters each. Her answer needs a few hundred on top.',
            control: html`<span>about ${String(tokens)} of ${String(SERVED_CONTEXT_TOKENS)} tokens</span>`,
            ...(tight
              ? {
                  warn: 'That is a large share. Her answer needs room too, and laws that get crowded out are a safety problem. Lower "Most text she is handed".',
                }
              : {}),
          }),
        ],
      });
    } catch {
      cost = section({
        title: 'What it costs',
        id: 'cost',
        scope: 'all',
        purpose: 'Her laws are not loaded in this process, so there is nothing to measure yet.',
      });
    }

    return send(
      reply,
      v,
      'conversation:memory',
      '/conversation/memory',
      'per-bot',
      html`${pageHead('conversation:memory')}${flash(req.query)}${memory}${cost}`,
      'Memory',
    );
  });

  /* ── Conversation, Nicknames ───────────────────────────────────────────── */

  app.get<{ Querystring: PageQuery }>('/conversation/nicknames', async (req, reply) => {
    const path = '/conversation/nicknames';
    const v = await loadView(ctx, req);

    const namesScope = ownScope(
      v,
      path,
      'names',
      'Such as "Cindy". Used where her name should stand, one of them gets a retort and nothing else.',
    );
    const names = section({
      title: 'Names she does not answer to',
      id: 'names',
      ...namesScope,
      form: formSpec(v, 'nicknames', 'bot', ['words']),
      rows: [
        row({
          label: 'Nicknames',
          hint: `Separated by commas. Each is matched as a whole word, so a short one never fires on an ordinary word.${ownNote(v, 'nicknames.words')}`,
          control: field.text('words', list(v.eff.nicknames.words), {
            ...(v.botId === null ? { def: list(D.nicknames.words) } : {}),
          }),
        }),
      ],
    });

    const answering = section({
      title: 'What happens when a member uses one',
      id: 'answering',
      scope: 'all',
      purpose: 'Whether a nickname gets a retort, and when she stops answering them.',
      form: formSpec(v, 'nicknames', 'all', ['enabled', 'spamLimit']),
      rows: [
        row({
          label: 'Answer a nickname with a retort',
          hint: 'Off, she does not react to a nickname at all.',
          control: field.toggle('enabled', v.shared.nicknames.enabled, { def: D.nicknames.enabled }),
        }),
        row({
          label: 'The retorts',
          id: 's-retorts-link',
          hint: 'What she answers, one line per retort and per language. She does not repeat the one she used last.',
          control: textLink(`/character/voice${botQuery(v) ? `?${botQuery(v)}` : ''}#retorts`, 'Voice and texts, Retorts'),
        }),
      ],
      advanced: [
        row({
          label: 'Nicknames in a row before she stops answering',
          hint: 'From one member, without anything else in between. Set it high to let the nickname game run.',
          control: field.number('spamLimit', v.shared.nicknames.spamLimit, {
            min: 1,
            max: 1000,
            unit: 'in a row',
            def: D.nicknames.spamLimit,
          }),
        }),
      ],
    });

    return send(
      reply,
      v,
      'conversation:nicknames',
      path,
      'mixed',
      html`${pageHead('conversation:nicknames', {
        purpose: 'Short forms of her name she does not answer to, and what happens when a member uses one.',
      })}${flash(req.query)}${names}${answering}`,
      'Nicknames',
    );
  });

  /* ── Conversation, Answer checks ───────────────────────────────────────── */

  app.get<{ Querystring: PageQuery }>('/conversation/checks', async (req, reply) => {
    const v = await loadView(ctx, req);
    const botNameOf = (id: number | null | undefined): string =>
      id === null || id === undefined ? 'no bot' : (v.bots.find((b) => b.id === id)?.displayName ?? `bot ${String(id)}`);
    const costOf = (cost: 'stripped' | 'draft' | 'silence', strippedWords: string): string =>
      cost === 'stripped' ? strippedWords : cost === 'draft' ? 'The fixed line was sent instead' : 'The answer was lost';

    const forged = recentForgedLines(25);
    const guarded = markersFromTemplates(
      Object.values(v.eff.persona).flatMap((strings) =>
        Object.values(strings as Record<string, string>).filter((value): value is string => typeof value === 'string'),
      ),
    );
    // Some sentences ship opening with what the panel fills in and never had this protection.
    // That is how they ship, so it is said and not warned about; the warning is for a sentence
    // that LOST its protection by being rewritten.
    const shippedOpen = new Set(
      markersFromTemplates(
        Object.values(D.persona).flatMap((strings) => Object.values(strings as Record<string, string>)),
      ).unguarded,
    );
    const lostProtection = guarded.unguarded.filter((text) => !shippedOpen.has(text));
    const notHers = section({
      title: 'Lines that are not hers to write',
      id: 'not-hers',
      scope: 'all',
      purpose:
        'The sources under an answer, the warning with its count and every other line the panel fills in are written by the panel. When the model writes one of them itself, it is taken out before the message is sent. The member never sees it.',
      rows: [
        ...facts('not-hers', [['Taken out since the restart', String(forgedLineCount())]]),
        row({
          label: 'Lines that are protected',
          hint: `Counted over the sentences ${v.botId === null ? 'all bots have' : `of ${v.botName ?? 'this bot'}`}. A sentence is protected when the panel fills something into it and it opens with a few fixed words to recognise it by. ${String(guarded.unguarded.length)} more cannot be protected because they open with what the panel fills in${shippedOpen.size > 0 ? `; ${String(guarded.unguarded.length - lostProtection.length)} of those ship that way` : ''}.`,
          control: html`<span>${String(guarded.markers.length)}</span>`,
          ...(lostProtection.length > 0
            ? {
                warn: html`${String(lostProtection.length)} sentence(s) you rewrote now open with what
                  the panel fills in and lost their protection:
                  ${lostProtection
                    .slice(0, 3)
                    .map((text) => `"${truncate(text, 60)}"`)
                    .join(', ')}.
                  Put a few fixed words in front under <a href="/character/voice">Voice and texts</a>.`,
              }
            : {}),
        }),
      ],
      body: logBody(
        ['When', 'Bot', 'Kind of reply', 'Where', 'What was taken out'],
        forged.map(
          (f) => html`<tr>
            <td style="white-space:nowrap">${when(f.at)}</td>
            <td>${botNameOf(f.botProfileId)}</td>
            <td>${f.kind}</td>
            <td>${f.where === 'line' ? 'A line of its own' : 'The end of a sentence'}</td>
            <td>${f.text}</td>
          </tr>`,
        ),
        `Nothing taken out since the last restart. ${KEPT}`,
      ),
    });

    const refusals = recentInventedRefusals(25);
    const invented = section({
      title: 'Refusals she invented',
      id: 'invented-refusals',
      scope: 'all',
      purpose:
        'A sentence in which she refuses something this bot can do, such as "I won\'t look it up for you" from a bot whose web search is on. It is judged against what is switched on for that bot, so a refusal that is true always stands. The rest of the answer is sent.',
      rows: facts('refusals', [
        ['Taken out since the restart', String(inventedRefusalCount())],
        [
          'Answers lost with them',
          `${String(refusals.filter((r) => r.cost !== 'stripped').length)} of the newest ${String(refusals.length)}`,
          'Nothing worth sending was left after the sentence was taken out.',
        ],
      ]),
      body: logBody(
        ['When', 'Bot', 'Kind of reply', 'Refused', 'What it cost', 'The sentence'],
        refusals.map(
          (r) => html`<tr>
            <td style="white-space:nowrap">${when(r.at)}</td>
            <td>${botNameOf(r.botProfileId)}</td>
            <td>${r.kind}</td>
            <td>${r.ability}</td>
            <td>${costOf(r.cost, 'Sentence out, the rest sent')}</td>
            <td>${r.text}</td>
          </tr>`,
        ),
        `Nothing taken out since the last restart. ${KEPT}`,
      ),
    });

    const selfClaims = recentSelfClaims(25);
    const offers = section({
      title: 'Offers she cannot keep, and questions waved away',
      id: 'offers',
      scope: 'all',
      purpose:
        'Two kinds of sentence are taken out. An offer of something she cannot do: "I can\'t make pictures, but I can help you find some" loses its second half. And a line that waves a question away instead of answering it. Saying she does not know is an answer and stays. What she cannot do is fixed: pictures, video, reminders, and email, SMS or phone calls.',
      rows: facts('offers', [
        ['Taken out since the restart', String(selfClaimCount())],
        [
          'Answers lost with them',
          `${String(selfClaims.filter((c) => c.cost !== 'stripped').length)} of the newest ${String(selfClaims.length)}`,
          'Nothing worth sending was left after the sentence was taken out.',
        ],
      ]),
      body: logBody(
        ['When', 'Bot', 'Kind of reply', 'What', 'What it cost', 'The sentence'],
        selfClaims.map(
          (c) => html`<tr>
            <td style="white-space:nowrap">${when(c.at)}</td>
            <td>${botNameOf(c.botProfileId)}</td>
            <td>${c.kind}</td>
            <td>
              ${c.what === 'false-offer' ? `Offered: ${c.ability ?? 'something she cannot do'}` : 'Waved the question away'}
            </td>
            <td>${costOf(c.cost, 'Sentence out, the rest sent')}</td>
            <td>${c.text}</td>
          </tr>`,
        ),
        `Nothing taken out since the last restart. ${KEPT}`,
      ),
    });

    const claims = recentMemberClaims(25);
    const aboutMembers = section({
      title: 'Claims about members',
      id: 'claims',
      scope: 'all',
      purpose:
        'Is she saying something about a person that nobody checked? A request to set a law aside is refused, whoever seems to ask. And a verdict about what a member said or never said is taken out when she could not know it: "nobody ever said that", or a claim about a time before the chat she is shown. What she can see in the chat in front of her, she may say.',
      rows: facts('claims', [['Refused or taken out since the restart', String(memberClaimCount())]]),
      body: logBody(
        ['When', 'Bot', 'What happened', 'Why', 'The words'],
        claims.map(
          (c) => html`<tr>
            <td style="white-space:nowrap">${when(c.at)}</td>
            <td>${botNameOf(c.botProfileId)}</td>
            <td>
              ${c.action === 'refused-override'
                ? 'Refused: asked to set a law aside'
                : c.action === 'refused-authority'
                  ? 'Refused: claimed to be in charge'
                  : c.action === 'stripped'
                    ? 'Claim out, the rest sent'
                    : 'Claim out, the honest line sent'}
            </td>
            <td>
              ${c.reason === 'universal-negative'
                ? 'Said that nobody said something'
                : c.reason === 'beyond-window'
                  ? 'Reached beyond the chat she is shown'
                  : 'A request to set a law aside'}
            </td>
            <td>${c.text}</td>
          </tr>`,
        ),
        `Nothing refused or taken out since the last restart. ${KEPT}`,
      ),
    });

    const blocked = recentBlockedNames(25);
    const names = section({
      title: "The member's name taken out of her answers",
      id: 'member-name',
      scope: 'all',
      purpose:
        'An answer may not carry the name of the member who just spoke. The name is taken out and the answer is sent: "Alice, good question" loses the address, a mention in the middle becomes "you". Only when the name cannot be taken out is the answer dropped. Then the fixed line goes out, or in free conversation nothing does.',
      rows: facts('member-name', [
        ['Names caught since the restart', String(blockedNameCount())],
        [
          'Answers lost outright',
          `${String(blocked.filter((b) => b.cost === 'silence').length)} of the newest ${String(blocked.length)}`,
          'The member got nothing at all.',
        ],
        [
          'Shortest name that is caught',
          `${String(MIN_BLOCKED_NAME_CHARS)} characters`,
          'Matched as a whole word. A shorter name cannot be told from an ordinary word, and every answer containing it would be lost.',
        ],
      ]),
      body: logBody(
        ['When', 'Bot', 'Kind of reply', 'Name', 'What it cost', 'What she had written'],
        blocked.map(
          (b) => html`<tr>
            <td style="white-space:nowrap">${when(b.at)}</td>
            <td>${botNameOf(b.botProfileId)}</td>
            <td>${b.kind}</td>
            <td>${b.literal}</td>
            <td>${costOf(b.cost, 'Name out, the answer sent')}</td>
            <td>${b.text}</td>
          </tr>`,
        ),
        `No name caught since the last restart. ${KEPT}`,
      ),
    });

    const denials = recentMemoryDenials(25);
    const denied = section({
      title: 'Said she cannot see the chat while she had it',
      id: 'denied-chat',
      scope: 'all',
      purpose:
        'An answer that says she cannot see the conversation although the conversation was in front of her. It is written down and never taken out: removing an honest "I cannot see that" would put a claim of memory in its place, which is worse. If members report it and this count stays at zero, the answer comes from somewhere this does not watch.',
      rows: facts('denied-chat', [['Written down since the restart', String(memoryDenialCount())]]),
      body: logBody(
        ['When', 'Bot', 'Messages she had', 'How far back', 'What she said'],
        denials.map(
          (d) => html`<tr>
            <td style="white-space:nowrap">${when(d.at)}</td>
            <td>${botNameOf(d.botProfileId)}</td>
            <td>${String(d.handed)}</td>
            <td style="white-space:nowrap">${String(d.windowMinutes)} min</td>
            <td>${d.text}</td>
          </tr>`,
        ),
        'None since the last restart.',
      ),
    });

    return send(
      reply,
      v,
      'conversation:checks',
      '/conversation/checks',
      'per-bot',
      html`${pageHead('conversation:checks')}${notHers}${invented}${offers}${aboutMembers}${names}${denied}`,
      'Answer checks',
    );
  });

  /* ── Conversation, Ignored messages ────────────────────────────────────── */

  app.get<{ Querystring: PageQuery }>('/conversation/ignored', async (req, reply) => {
    const v = await loadView(ctx, req);
    const botNameOf = (id: number | null | undefined): string =>
      id === null || id === undefined ? 'no bot' : (v.bots.find((b) => b.id === id)?.displayName ?? `bot ${String(id)}`);
    const misses = recentNearMisses(25);
    const keeping = v.shared.addressing.logNearMisses;

    const ignored = section({
      title: 'Recently ignored',
      id: 'ignored',
      scope: 'all',
      purpose:
        'A message that named her or was said to her and got no answer, with the reason. Use it to see whether a rule under Addressing is too strict.',
      rows: [
        row({
          label: 'Keeping this list',
          hint: 'The newest 25 are shown. The list is empty again after a restart.',
          control: html`${tag(keeping ? 'On' : 'Off', keeping ? 'on' : 'off')}
          ${textLink('/conversation/addressing#guards-advanced', 'Change under Addressing')}`,
          ...(keeping
            ? {}
            : {
                blocked: html`Nothing is written down while this is off. Switch on "Keep a list of
                  ignored messages" under
                  <a href="/conversation/addressing#guards-advanced">Addressing, Telling whether she is meant, Advanced</a>.`,
              }),
          free: true,
        }),
      ],
      body: logBody(
        ['When', 'Bot', 'Who', 'Why', 'Message', 'What she took it for'],
        misses.map(
          (n) => html`<tr>
            <td style="white-space:nowrap">${when(n.at)}</td>
            <td>${botNameOf(n.botProfileId)}</td>
            <td>${n.who}</td>
            <td>${IGNORED_WHY[n.reason]}</td>
            <td>${n.excerpt}</td>
            <td style="white-space:nowrap">
              ${n.intent ? `${n.intent}, ${(n.confidence ?? 0).toFixed(2)} sure` : ''}
            </td>
          </tr>`,
        ),
        'Nothing ignored since the last restart.',
      ),
    });

    return send(
      reply,
      v,
      'conversation:ignored',
      '/conversation/ignored',
      'shared',
      html`${pageHead('conversation:ignored')}${ignored}`,
      'Ignored messages',
    );
  });

  /* ── Character, Voice and texts ────────────────────────────────────────── */

  app.get<{ Querystring: PageQuery }>('/character/voice', async (req, reply) => {
    const v = await loadView(ctx, req);
    const langs = Object.keys(v.eff.persona).sort((a, b) =>
      a === v.shared.defaultLanguage ? -1 : b === v.shared.defaultLanguage ? 1 : a.localeCompare(b),
    );
    const lang = langs.includes(req.query.lang ?? '') ? (req.query.lang as string) : (langs[0] ?? 'en');
    const path = `/character/voice?lang=${lang}`;
    const mine = (v.eff.persona[lang] ?? {}) as Record<string, string>;
    const theirs = (v.shared.persona[lang] ?? {}) as Record<string, string>;
    const shipped = (D.persona[lang] ?? {}) as Record<string, string>;
    const bq = botQuery(v);

    const placed = new Set(PERSONA_GROUPS.flatMap((g) => [...g.keys, ...(g.rare ?? [])]));
    const rest = PERSONA_KEYS.filter((k) => !placed.has(k));
    const groups =
      rest.length > 0
        ? [
            ...PERSONA_GROUPS,
            {
              id: 'other',
              title: 'Other sentences',
              purpose: 'Sentences not sorted into a group yet.',
              keys: rest.slice(0, 12),
              rare: rest.slice(12),
            },
          ]
        : PERSONA_GROUPS;

    const strip = html`<nav class="tabs cv-langs" aria-label="Language of the texts">
      ${langs.map(
        (l) =>
          html`<a
            class="tab"
            href="/character/voice?lang=${l}${bq ? `&${bq}` : ''}"
            ${l === lang ? raw('aria-current="page"') : ''}
            >${langLabel(l)}${l === lang ? html`<span class="tul" aria-hidden="true"></span>` : ''}</a
          >`,
      )}
    </nav>`;

    const intro = section({
      title: 'Which of her two voices this is',
      id: 'two-voices',
      scope: v.botId === null ? 'all' : 'bot',
      botName: v.botName,
      purpose: html`These are the sentences she says when the panel has decided the answer: a member
        was published, a price was found, a search came back empty. The model may reword some of
        them; the meaning stays. How she sounds when she simply talks is her character, under
        <a href="/character/personality">Personality</a>. Empty a field and the sentence she ships
        with comes back. Each group below opens when you press it.`,
      body: html`<div class="cb cv-toc">
        ${groups.map((g) => html`<a class="jl" href="#${g.id}">${g.title}</a>`)}
        <a class="jl" href="#retorts">Retorts</a>
      </div>`,
    });

    const sections = groups.map((g, index) => {
      const sentence = (key: PersonaKey): SafeHtml => {
        const text = PERSONA_TEXT[key];
        const differs = v.botId !== null && (mine[key] ?? '') !== (theirs[key] ?? '');
        return row({
          label: text.label,
          hint: `${text.hint}${differs ? ' This bot has its own text.' : ''}`,
          control: field.area(key, mine[key] ?? '', {
            // As high as the text, or the third wording of four is out of sight.
            rows: Math.max(2, (mine[key] || shipped[key] || '').split('\n').length + 1),
            ...(shipped[key] !== undefined ? { def: shipped[key] } : {}),
          }),
        });
      };
      const rare = g.rare ?? [];
      return sentenceGroup({
        id: g.id,
        title: g.title,
        what: g.purpose,
        note:
          v.botId !== null
            ? html`What you do not change for this bot stays what all bots have (<a
                  href="${path}${path.includes('?') ? '&' : '?'}bot=shared#${g.id}"
                  >show that</a
                >).`
            : 'Shown here is what every bot has that was not given its own. To give one bot its own, choose it at the top.',
        scope: v.botId !== null ? 'bot' : 'all',
        botName: v.botName,
        form: formSpec(v, `persona:${lang}`, 'bot', [...g.keys, ...rare]),
        rows: g.keys.map(sentence),
        advanced: rare.map(sentence),
        // The first group arrives open, so the page shows what a group holds.
        open: index === 0,
      });
    });

    const retortScope = ownScope(
      v,
      path,
      'retorts',
      'What she answers when a member calls her by a nickname. One is picked each time, never the one she used last.',
    );
    const shippedRetorts = D.retorts[lang];
    const retorts = section({
      title: 'Retorts',
      id: 'retorts',
      ...retortScope,
      form: formSpec(v, `retorts:${lang}`, 'bot', ['retorts']),
      rows: [
        row({
          label: `Retorts, ${langLabel(lang)}`,
          id: 's-retorts',
          hint:
            v.botId === null
              ? `One per line. Empty the list and the ones she ships with come back.${ownNote(v, 'retorts')}`
              : `One per line. Empty the list and this bot has no retort in this language.${ownNote(v, 'retorts')}`,
          control: field.area('retorts', (v.eff.retorts[lang] ?? []).join('\n'), {
            rows: 12,
            ...(v.botId === null && shippedRetorts !== undefined ? { def: shippedRetorts.join('\n') } : {}),
          }),
        }),
        row({
          label: 'Which names count as a nickname',
          id: 's-nicknames-link',
          hint: 'The names themselves, and whether a nickname is answered at all.',
          control: textLink(`/conversation/nicknames${bq ? `?${bq}` : ''}`, 'Conversation, Nicknames'),
        }),
      ],
    });

    return send(
      reply,
      v,
      'character:voice',
      path,
      'mixed',
      html`${pageHead('character:voice')}${flash(req.query)}${strip}${intro}${sections}${retorts}`,
      'Voice and texts',
    );
  });

  /* ── Character, About herself ──────────────────────────────────────────── */

  app.get<{ Querystring: PageQuery }>('/character/about', async (req, reply) => {
    const path = '/character/about';
    const v = await loadView(ctx, req);
    const sh = v.shared;
    const bq = botQuery(v);

    const runs = section({
      title: 'Where she runs',
      id: 'where-she-runs',
      scope: 'all',
      purpose: html`When a member asks where she runs, whether it is a rented server or what hardware
        she has, she answers with these lines and nothing else. Her character may phrase a fact;
        it cannot change one, and it cannot fill in a line you left empty: for that she says she
        has not been told. Each line is printed after its label, word for word. The sentence
        around them is under
        <a href="/character/voice${bq ? `?${bq}` : ''}#s-runfacts">Voice and texts</a>.`,
      // Sent with the bot, as this form always was: for this section the handler writes the
      // three lines to the record of all bots whichever bot is named (CCB-S6-024).
      form: formSpec(v, 'runfacts', 'bot', ['runBot', 'runModel', 'runHardware']),
      rows: [
        row({
          label: 'Where the bot runs',
          hint: 'Her process and its database. Printed after "The bot itself:". Up to 200 characters.',
          control: field.text('runBot', sh.runFacts.bot, {
            placeholder: 'a rented server in ...',
            maxlength: 200,
            def: D.runFacts.bot,
          }),
        }),
        row({
          label: 'Where the model runs',
          hint: html`The language model that writes her free conversation. Its name is added from
            <a href="/engine/models">Engine, Models</a>.`,
          control: field.text('runModel', sh.runFacts.model, {
            placeholder: "my operator's own machine",
            maxlength: 200,
            def: D.runFacts.model,
          }),
        }),
        row({
          label: 'What you want to say about the hardware',
          hint: 'Graphics card, operating system, anything else. Write only what a stranger may read.',
          control: field.text('runHardware', sh.runFacts.hardware, {
            placeholder: 'one graphics card, Linux',
            maxlength: 200,
            def: D.runFacts.hardware,
          }),
        }),
      ],
    });

    const find = section({
      title: 'Where to find her',
      id: 'where-to-find-her',
      scope: 'all',
      purpose: 'The addresses she gives out. An address has to begin with https://, or nothing is saved.',
      form: formSpec(v, 'links', 'all', ['siteUrl', 'projectUrl', 'archiveUrl']),
      rows: [
        row({
          label: 'Website',
          hint: 'The first link at the foot of the help message. Empty leaves it out.',
          control: field.text('siteUrl', sh.siteUrl, { placeholder: 'https://...', maxlength: 200, type: 'url', def: D.siteUrl }),
        }),
        row({
          label: 'Project',
          hint: 'The second link at the foot of the help message, and the address she gives when asked where her source is. Empty leaves it out.',
          control: field.text('projectUrl', sh.projectUrl, {
            placeholder: 'https://...',
            maxlength: 200,
            type: 'url',
            def: D.projectUrl,
          }),
        }),
        row({
          label: 'Public archive',
          hint: 'Not in the help message. The address she gives in conversation when asked where the public archive is. Empty means she has none to give.',
          control: field.text('archiveUrl', sh.archiveUrl, {
            placeholder: 'https://...',
            maxlength: 200,
            type: 'url',
            def: D.archiveUrl,
          }),
        }),
      ],
    });

    const isScope = ownScope(
      v,
      path,
      'what-she-is',
      'What she is told she is, as a fact she can use in conversation.',
    );
    const what = section({
      title: 'What she is',
      id: 'what-she-is',
      ...isScope,
      form: formSpec(v, 'links', 'bot', ['botLabel']),
      rows: [
        row({
          label: 'What she calls herself',
          hint: `For example "(SimpleX AI Bot)". Not in the help message. Empty means she is told nothing.${ownNote(v, 'botLabel')}`,
          control: field.text('botLabel', v.eff.botLabel, { maxlength: 60, def: D.botLabel }),
        }),
      ],
    });

    return send(
      reply,
      v,
      'character:about',
      path,
      'mixed',
      html`${pageHead('character:about')}${flash(req.query)}${runs}${find}${what}`,
      'About herself',
    );
  });

  /* ── Character, Language ───────────────────────────────────────────────── */

  app.get<{ Querystring: PageQuery }>('/character/language', async (req, reply) => {
    const v = await loadView(ctx, req);
    const sh = v.shared;

    const language = section({
      title: 'Which language she answers in',
      id: 'language',
      scope: 'all',
      purpose:
        'She can answer in every language she has her own sentences for, and in no other. Choosing wrong costs one answer in the wrong language and nothing else: it never changes consent or what a command does.',
      form: formSpec(v, 'language', 'all', ['replyLanguageMode', 'defaultLanguage', 'rememberMemberLanguage']),
      rows: [
        row({
          label: 'She answers in',
          hint: 'With "The language of the message" she falls back on the default language when a message gives no clue.',
          control: field.select(
            'replyLanguageMode',
            sh.replyLanguageMode,
            REPLY_LANGUAGE_MODES.map((m) => [m, REPLY_LANGUAGE_MODE_LABELS[m]] as const),
            { def: D.replyLanguageMode },
          ),
        }),
        row({
          label: 'Default language',
          hint: 'Used when a message gives no clue. Offered are the languages she has her own sentences for.',
          control: field.select(
            'defaultLanguage',
            sh.defaultLanguage,
            [...new Set([...Object.keys(sh.persona).sort(), sh.defaultLanguage])].map((l) => [l, langLabel(l)] as const),
            { def: D.defaultLanguage },
          ),
        }),
        row({
          label: "Remember a member's language",
          hint: 'A message that gives no clue is answered in the language of the message it replies to, or, soon after an answer, of their last one.',
          control: field.toggle('rememberMemberLanguage', sh.rememberMemberLanguage, { def: D.rememberMemberLanguage }),
        }),
      ],
      body: html`<div class="cb">
        <h3 class="cv-h">How the language of an answer is decided, in this order</h3>
        <ol class="cv-ol">
          <li>"Always the default language" ends it.</li>
          <li>
            A question she asked back keeps its language, so a question and its answer never
            switch half way.
          </li>
          <li>
            The small words of the message are counted, German against English, and the winner
            needs a clear lead. One stray "hallo" does not turn an English message German.
          </li>
          <li>
            If that decides nothing, something only German has decides: a German command word
            such as "erkläre" or "zeige", or one of ä, ö, ü, ß.
          </li>
          <li>Otherwise the language she remembers for that member, if that is switched on.</li>
          <li>Otherwise the default language.</li>
        </ol>
      </div>`,
    });

    return send(
      reply,
      v,
      'character:language',
      '/character/language',
      'shared',
      html`${pageHead('character:language')}${flash(req.query)}${language}`,
      'Language',
    );
  });

  /* ── Publishing, Archive: What is published ────────────────────────────── */

  app.get<{ Querystring: PageQuery }>('/publishing/archive/recorded', async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const a = ctx.archive.get();
    const form = (fields: readonly string[]): FormSpec => ({
      action: '/interaction',
      csrf,
      hidden: { section: 'archive', _fields: fields.join(','), _view: '' },
    });

    const own = section({
      title: 'Her own messages',
      id: 'her-messages',
      scope: 'all',
      purpose:
        'She is not a member and gives no consent: whether her side of a conversation is public is decided here. Messages of members are not affected.',
      form: form(['publishBotMessages', 'mentionGuard']),
      rows: [
        row({
          label: 'Publish her replies',
          hint: 'Off, every message of hers leaves the public stream at once. Nothing is deleted: switch it on again and they are back.',
          control: field.toggle('publishBotMessages', a.publishBotMessages, { def: DEFAULT_ARCHIVE.publishBotMessages }),
        }),
        row({
          label: 'When her reply names a member who has not agreed',
          hint: html`Checked every time the stream is read, so a member who takes consent back also
            disappears from replies that were already public. With "Replace the name" the message
            stays up, and a copy somebody already fetched keeps the old text. What replaces the
            name is the sentence "Stands in for a member who has not agreed" under
            <a href="/character/voice#s-redactedmember">Voice and texts</a>.`,
          control: field.select(
            'mentionGuard',
            a.mentionGuard,
            [
              ['redact', 'Replace the name'],
              ['withhold', 'Do not publish the message'],
            ],
            { def: DEFAULT_ARCHIVE.mentionGuard },
          ),
        }),
      ],
    });

    const questions = section({
      title: 'Which questions of members are published',
      id: 'member-questions',
      scope: 'all',
      purpose:
        'A question to her is that member\'s own message, so it is public when the member agreed, unless its kind is switched off here. An answer whose question is switched off is left out with it, so she never answers nobody. Talk about consent itself (the request, her question, the yes or no) is never published.',
      form: form(OFFERED_MEMBER_KINDS.map((c) => `mcat:${c}`)),
      rows: OFFERED_MEMBER_KINDS.map((c) =>
        row({
          label: MEMBER_KIND[c].label,
          hint: MEMBER_KIND[c].hint,
          control: field.toggle(`mcat:${c}`, a.memberCategories[c], { def: DEFAULT_ARCHIVE.memberCategories[c] }),
        }),
      ),
    });

    const replies = section({
      title: 'Which of her replies are published',
      id: 'her-replies',
      scope: 'all',
      purpose:
        'Each kind of reply has its own switch, and all of them need "Publish her replies" above. A reply of a kind that has no switch is never published.',
      form: form(OFFERED_REPLY_KINDS.map((c) => `cat:${c}`)),
      rows: [
        ...OFFERED_REPLY_KINDS.map((c) =>
          row({
            label: REPLY_KIND[c].label,
            hint: REPLY_KIND[c].hint,
            control: field.toggle(`cat:${c}`, a.categories[c], { def: DEFAULT_ARCHIVE.categories[c] }),
          }),
        ),
        row({
          label: "Channel announcements beside members' messages",
          id: 's-channel-announcements',
          hint: 'Whether the announcements of public channels also appear in streams that show every group. It is switched on the page of the channels, where a channel is made public too. Saving this page never changes it.',
          control: html`${tag(a.categories.bridge ? 'Shown' : 'Not shown', a.categories.bridge ? 'on' : 'off')}
          ${textLink('/publishing/announcements#in-stream', 'Change under Announcements block')}`,
        }),
      ],
    });

    reply.type('text/html');
    return page({
      title: 'Archive, What is published',
      active: 'publishing:archive',
      csrfToken: csrf,
      body: html`${pageHead('publishing:archive', { tab: 'recorded' })}${flash(req.query)}${own}${questions}${replies}`,
    });
  });

  /* ── The one route that saves all of it ────────────────────────────────── */

  app.post('/interaction', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const section = bodyString(body, 'section');
    const actor = req.session?.username ?? 'unknown';
    /**
     * WHICH BOT IS BEING EDITED, decided BEFORE the merge rather than after it (CCB-S5-006).
     *
     * `next` has to start from the settings this save is editing. For the shared record that
     * is the shared one; for a bot it is that bot's own effective settings, and the difference
     * is not cosmetic. A page can carry two per-bot settings edited by two different forms:
     * the nickname list and the retorts, her sentences and what she calls herself. The loop
     * below writes an override for every per-bot key of the section, so starting from the
     * shared record made each unsubmitted one compare equal to shared and CLEAR the bot's
     * deviation. Saving the retorts form wiped the bot's nickname list; saving the links form
     * wiped its persona.
     */
    const requested = Number.parseInt(bodyString(body, 'botProfileId'), 10);
    const targetBot = Number.isSafeInteger(requested) && requested > 0 ? requested : null;
    const sharedRequested = targetBot === null && bodyString(body, 'botScope') === 'shared';

    /**
     * WHICH FIELDS THIS FORM CARRIES (CCB-S6-035).
     *
     * A section of the old page is often two forms now: one for this bot and one for all
     * bots, or one half on another page. The handler used to rebuild a whole section from the
     * request, where a switch that is not sent reads as "off". A form that carries half a
     * section would therefore have switched the other half off. So a form names its fields,
     * and every field it does not name keeps what is stored. A request that names none is the
     * whole section, exactly as before.
     */
    const carried = carriedFields(body);
    const has = (name: string): boolean => carried === null || carried.has(name);

    /**
     * WHERE THE SAVE RETURNS TO. The page the section stands on now, the section on it, and
     * the view the operator was in: `_view` is `shared` or a bot id when the address named
     * it, and empty for the session's bot, so saving a section that holds for all bots does
     * not throw him out of the bot he is editing. A request without `_view` keeps the old
     * rule: back to the bot that was saved, or to the shared view.
     */
    const landing = landingOf(section, targetBot !== null, carried);
    const view = typeof body['_view'] === 'string' ? body['_view'].trim() : null;
    const viewBot =
      view === null
        ? targetBot !== null
          ? String(targetBot)
          : sharedRequested
            ? 'shared'
            : ''
        : view === 'shared' || /^\d+$/.test(view)
          ? view
          : '';
    const back = (params: Record<string, string>): string => {
      const query = new URLSearchParams({ ...(landing.query ?? {}), ...params });
      if (viewBot !== '') query.set('bot', viewBot);
      return `${landing.path}?${query.toString()}${landing.fragment ? `#${landing.fragment}` : ''}`;
    };

    try {
      // Read INSIDE the try, and read the rows rather than the cache. `interaction.get(id)`
      // answers with the shared record on a cache miss, which is the right trade for a reply
      // and the wrong one for a save: it would silently rebase this bot on shared values and
      // clear every deviation the form did not carry. A read that fails throws to the handler
      // below and the operator is told, instead of losing settings quietly.
      const next = cloneSettings(
        targetBot === null
          ? interaction.get()
          : applySettingOverrides(
              interaction.get(),
              await listSettingOverridesForBot(ctx.db, targetBot),
            ),
      );

      if (section === 'addressing') {
        // REFUSED HERE, not left to the normalizer (CCB-S5-013). `normalizeInteraction`
        // must always produce a usable wake word, so an unusable one falls back to the
        // shipped default: saving "Rick Sanchez" would have silently renamed the bot to
        // Cinderella under a "Saved." banner, which is the masking this repo forbids. The
        // reason comes from `wakeWordProblem`, so this page and bot creation print the
        // same sentence rather than inventing two.
        //
        // VALIDATED ONLY WHEN SUBMITTED (D-228): the form for all bots does not carry the
        // field, because the wake word is per bot (CCB-S5-006) and the shared record may
        // legitimately hold none.
        if (typeof body['wakeWord'] === 'string') {
          const problem = wakeWordProblem(bodyString(body, 'wakeWord'));
          if (problem !== null) throw new Error(problem);
          next['wakeWord'] = bodyString(body, 'wakeWord');
        }
        if (has('naturalAddressing')) next['naturalAddressing'] = 'naturalAddressing' in body;
        if (has('greetings')) next['greetings'] = bodyString(body, 'greetings');
      } else if (section === 'guards') {
        const addressing = { ...((next['addressing'] ?? {}) as Record<string, unknown>) };
        if (has('addressingMode')) addressing['mode'] = bodyString(body, 'addressingMode');
        for (const flag of [
          'ignoreForwarded',
          'silenceOnUnknown',
          'strongSignalGreeting',
          'strongSignalReply',
          'strongSignalWindow',
          'logNearMisses',
        ]) {
          if (has(flag)) addressing[flag] = flag in body;
        }
        for (const number of ['maxInstructionLength', 'lengthGuardConfidence']) {
          if (has(number)) addressing[number] = bodyString(body, number);
        }
        next['addressing'] = addressing;
        for (const key of ['confidenceThreshold', 'fillerPrefixes', 'maxPrefixWords', 'maxPrefixChars']) {
          if (has(key)) next[key] = bodyString(body, key);
        }
      } else if (section === 'followup') {
        if (has('intentCarryover')) next['intentCarryover'] = 'intentCarryover' in body;
        if (has('carryOverStopWords')) next['carryOverStopWords'] = bodyString(body, 'carryOverStopWords');
      } else if (section === 'going-on') {
        for (const key of ['goesOn', 'followUpSeconds', 'lateAfterMinutes']) {
          if (has(key)) next[key] = bodyString(body, key);
        }
      } else if (section === 'memory') {
        const memory = { ...((next['memory'] ?? {}) as Record<string, unknown>) };
        if (has('memoryMaxMessages')) memory['maxMessages'] = bodyString(body, 'memoryMaxMessages');
        if (has('memoryWindowMinutes')) memory['windowMinutes'] = bodyString(body, 'memoryWindowMinutes');
        if (has('memoryMaxChars')) memory['maxChars'] = bodyString(body, 'memoryMaxChars');
        next['memory'] = memory;
      } else if (section === 'language') {
        if (has('replyLanguageMode')) next['replyLanguageMode'] = bodyString(body, 'replyLanguageMode');
        if (has('defaultLanguage')) next['defaultLanguage'] = bodyString(body, 'defaultLanguage');
        if (has('rememberMemberLanguage')) next['rememberMemberLanguage'] = 'rememberMemberLanguage' in body;
      } else if (section === 'replies') {
        const stored = (next['namePrefix'] ?? {}) as { enabled?: unknown; templates?: Record<string, unknown> };
        // The whole section sends every opening; a form that names its fields changes the
        // ones it sends and keeps the others.
        const templates: Record<string, unknown> = carried === null ? {} : { ...(stored.templates ?? {}) };
        for (const key of Object.keys(body)) {
          if (key.startsWith('prefix:') && has(key)) templates[key.slice('prefix:'.length)] = bodyString(body, key);
        }
        const prefixed = has('namePrefixEnabled') ? 'namePrefixEnabled' in body : stored.enabled;
        next['namePrefix'] = { enabled: prefixed, templates };
        // One switch on the page, three ways in the record: a reply, or a message of its own
        // with or without the member's name in front.
        if (has('answerAsReply')) {
          next['replyMode'] = 'answerAsReply' in body ? 'quote' : prefixed === false ? 'plain' : 'mention';
        }
        if (has('replyLimitPerMember')) next['replyLimitPerMember'] = bodyString(body, 'replyLimitPerMember');
        if (has('replyLimitPerChat')) next['replyLimitPerChat'] = bodyString(body, 'replyLimitPerChat');
      } else if (section === 'nicknames') {
        const stored = (next['nicknames'] ?? {}) as Record<string, unknown>;
        next['nicknames'] = {
          enabled: has('enabled') ? 'enabled' in body : stored['enabled'],
          words: has('words') ? bodyString(body, 'words') : stored['words'],
          spamLimit: has('spamLimit') ? bodyString(body, 'spamLimit') : stored['spamLimit'],
        };
      } else if (section === 'consent') {
        if (has('affirmations')) next['affirmations'] = bodyString(body, 'affirmations');
        if (has('declines')) next['declines'] = bodyString(body, 'declines');
        if (has('undoWindowSeconds')) next['undoWindowSeconds'] = bodyString(body, 'undoWindowSeconds');
      } else if (section === 'legal') {
        const pages = { ...((next['legalPages'] ?? {}) as Record<string, unknown>) };
        for (const { key, name } of LEGAL_FIELDS) {
          if (!has(key)) continue;
          const given = bodyString(body, key).trim();
          if (given !== '' && !isHttpsAddress(given)) {
            throw new Error(`"${name}" has to begin with https://. Nothing was changed.`);
          }
          if (given.length > LEGAL_ADDRESS_MAX) {
            throw new Error(`"${name}" is longer than ${String(LEGAL_ADDRESS_MAX)} characters. Nothing was changed.`);
          }
          pages[key] = given;
        }
        next['legalPages'] = pages;
      } else if (section === 'links') {
        // REFUSED HERE, not left to the normalizer. `normalizeInteraction` turns an address
        // that is not https into an empty one, so "http://example.org" used to come back as
        // an emptied field under "Saved": a value thrown away and reported as kept. Empty is
        // a choice and stays allowed.
        const addressNames: Record<string, string> = {
          siteUrl: 'Website',
          projectUrl: 'Project',
          archiveUrl: 'Public archive',
        };
        for (const [key, name] of Object.entries(addressNames)) {
          if (!has(key)) continue;
          const given = bodyString(body, key).trim();
          if (given !== '' && !isHttpsAddress(given)) {
            throw new Error(`"${name}" has to begin with https://. Nothing was changed.`);
          }
        }
        for (const key of ['siteUrl', 'archiveUrl', 'projectUrl', 'botLabel']) {
          if (has(key)) next[key] = bodyString(body, key);
        }
      } else if (section === 'runfacts') {
        const stored = (next['runFacts'] ?? {}) as Record<string, unknown>;
        next['runFacts'] = {
          bot: has('runBot') ? bodyString(body, 'runBot') : stored['bot'],
          model: has('runModel') ? bodyString(body, 'runModel') : stored['model'],
          hardware: has('runHardware') ? bodyString(body, 'runHardware') : stored['hardware'],
        };
      } else if (section.startsWith('persona:')) {
        const lang = section.slice('persona:'.length);
        const persona = (next['persona'] ?? {}) as Record<string, Record<string, string>>;
        const stored = persona[lang] ?? {};
        const strings: Record<string, string> = {};
        for (const key of PERSONA_KEYS) strings[key] = has(key) ? bodyString(body, key) : (stored[key] ?? '');
        // The help field is the FIRST LINE only (CCB-S6-024). It used to be a template
        // carrying {commands} and {consent}; the body is built from what is switched on
        // now, so a text still holding either slot would print it raw. Refused by name.
        if (has('help') && isOldHelpTemplate(strings['help'] ?? '')) {
          throw new Error(
            'The help first line still holds {commands} or {consent}. Those are gone: the ' +
              'lines under the first one are built from what is switched on for this bot. ' +
              'Write the one line that says who she is, or clear the field for the default.',
          );
        }
        persona[lang] = strings;
        next['persona'] = persona;
      } else if (section.startsWith('retorts:')) {
        const lang = section.slice('retorts:'.length);
        const retorts = (next['retorts'] ?? {}) as Record<string, unknown>;
        retorts[lang] = bodyString(body, 'retorts');
        next['retorts'] = retorts;
      } else if (section === 'archive') {
        const stored = ctx.archive.get();
        // A kind the form names is on when it was sent. A kind it does not name keeps what
        // is stored, except the ones no form offers (consent talk), which every save has
        // always written as off.
        //
        // `bridge` is the exception (CCB-S6-035): it is switched on Channel announcements
        // (`POST /bridge/in-stream`) and this page only states it. So a request that does not
        // send it leaves the stored value alone, whether it names its fields or not: saving
        // this page can never switch it off. A request that does send it is honoured.
        const categories: Record<string, boolean> = {};
        for (const c of REPLY_CATEGORIES) {
          categories[c] =
            c === 'bridge'
              ? 'cat:bridge' in body || stored.categories.bridge
              : carried === null || carried.has(`cat:${c}`)
                ? `cat:${c}` in body
                : c === 'consent'
                  ? false
                  : stored.categories[c];
        }
        const memberCategories: Record<string, boolean> = {};
        for (const c of MEMBER_CATEGORIES) {
          memberCategories[c] =
            carried === null || carried.has(`mcat:${c}`)
              ? `mcat:${c}` in body
              : c === 'consent' || c === 'confirmation'
                ? false
                : stored.memberCategories[c];
        }
        await ctx.archive.save(
          {
            publishBotMessages: has('publishBotMessages') ? 'publishBotMessages' in body : stored.publishBotMessages,
            // No form holds this switch any more (CCB-S6-035): it changed no file. Whatever a
            // request says about it, the stored value stays as it is.
            stripMediaMetadata: stored.stripMediaMetadata,
            mentionGuard: has('mentionGuard') ? bodyString(body, 'mentionGuard') : stored.mentionGuard,
            categories,
            memberCategories,
          },
          actor,
        );
        return reply.redirect(back({ saved: '1' }));
      } else if (section === 'reset') {
        await interaction.save(DEFAULT_INTERACTION, actor);
        return reply.redirect(back({ saved: '1' }));
      } else if (section === 'ai-runtime') {
        const action = bodyString(body, 'action');
        if (action === 'test') {
          await testAiRuntimeConnection();
          return reply.redirect(back({ ok: 'The model answered.', tested: '1' }));
        }
        if (action === 'enable') {
          await setThinker('local', actor);
          return reply.redirect(back({ saved: '1' }));
        }
        if (action === 'disable') {
          await setThinker('rules', actor);
          return reply.redirect(back({ saved: '1' }));
        }
        throw new Error('Unknown action for the language model.');
      } else {
        return reply.redirect(`/conversation/addressing?error=${encodeURIComponent('Unknown section.')}`);
      }

      // ── SHARED SAVE, OR ONE BOT'S DEVIATION (CCB-S5-006) ──────────────────
      //
      // The whole `next` object has already been parsed by the section handlers above, so
      // this reuses every one of them rather than adding a second parser that would drift.
      // What it changes is WHERE the result goes: with a bot selected, only the per-bot
      // keys are written, as deviations, and a value equal to the shared one CLEARS the
      // deviation rather than storing a copy of it. Storing the copy would freeze that bot
      // at today's shared value and quietly stop later shared edits reaching it.
      // ── THE SHARED FIELDS OF THESE TWO FORMS SAVE WHICHEVER BOT IS SELECTED ──
      //
      // (CCB-S6-024.) The per-bot branch below writes only per-bot keys, so a shared
      // field submitted while a bot is selected was dropped and the page still said
      // "Saved". So the shared keys of these two sections are written to the shared record
      // first, from the shared record and not from this bot's merged view, so nothing of the
      // bot's leaks into it. Only the keys the form carries: a form that carries none of
      // them (what she calls herself, on its own) writes nothing shared.
      if (targetBot !== null && (section === 'runfacts' || section === 'links')) {
        const sharedNext = cloneSettings(interaction.get());
        const keys =
          section === 'runfacts'
            ? has('runBot') || has('runModel') || has('runHardware')
              ? ['runFacts']
              : []
            : ['siteUrl', 'archiveUrl', 'projectUrl'].filter((key) => has(key));
        if (keys.length > 0) {
          for (const key of keys) sharedNext[key] = next[key];
          await interaction.save(sharedNext, actor);
        }
      }

      if (targetBot !== null) {
        const shared = interaction.get();
        /**
         * NORMALIZED BEFORE IT IS STORED (CCB-S5-006).
         *
         * This file's first rule is that everything arriving from the admin form is untrusted
         * and `normalizeInteraction` clamps it. The per-bot branch was skipping that entirely,
         * because it read out of the merged form data and returned before the shared save that
         * normalizes. Measured, it stored a confidence threshold as the string "0.9", a
         * nickname list as one newline-joined string that `for (const nick of ...)` then walked
         * CHARACTER BY CHARACTER, and a wake word with the operator's spaces still on it. The
         * bot with the deviation was the one running on unclamped values, which is the wrong
         * way round.
         */
        const normalized = normalizeInteraction(next);
        // What this bot's wake word would be if it followed its own name (CCB-S5-030). Null
        // when nothing usable derives, in which case the shared value stays the baseline.
        const derivedWake = wakeWordForNewBot((await botDisplayName(ctx.db, targetBot)) ?? '');
        let written = 0;
        let cleared = 0;
        for (const placement of SETTING_SCOPES) {
          if (placement.scope !== 'per-bot') continue;
          if (placement.section !== scopeSectionOf(section)) continue;
          // Retorts are the one setting where blank is a VALUE rather than a request for the
          // shipped default; see `retortsForBot`.
          const submitted =
            placement.key === 'retorts'
              ? retortsForBot(next['retorts'], normalized)
              : readPath(normalized, placement.key);
          // WHAT COUNTS AS "NO DEVIATION" DIFFERS FOR THE WAKE WORD (CCB-S5-030).
          //
          // Every other setting falls back to the SHARED value, so submitting the shared value
          // means "I have not deviated" and the row goes. The wake word falls back to the
          // bot's own DISPLAY NAME, so the value meaning "I have not deviated" is the one
          // derived from that name. Comparing against the shared value here would keep a row
          // for every bot whose wake word is its own name, which is every bot, and freeze it
          // at today's spelling exactly as creation used to.
          //
          // Case-insensitively, matching how detectAddress and wakeWordTakenBy compare: a word
          // differing only in case is the same word and should not pin a bot to it.
          const baseline =
            placement.key === 'wakeWord' && derivedWake !== null
              ? derivedWake
              : readPath(shared, placement.key);
          const unchanged =
            placement.key === 'wakeWord'
              ? typeof submitted === 'string' &&
                typeof baseline === 'string' &&
                submitted.toLocaleLowerCase() === baseline.toLocaleLowerCase()
              : JSON.stringify(submitted) === JSON.stringify(baseline);
          if (unchanged) {
            if (await clearSettingOverride(ctx.db, targetBot, placement.key)) cleared++;
          } else {
            await setSettingOverride(ctx.db, targetBot, placement.key, submitted);
            written++;
          }
        }
        // Every bot's effective settings derive from the shared record plus its own rows,
        // so the cache has to drop or the next message answers from the old wake word.
        interaction.invalidate();
        await writeAudit(ctx.db, actor, 'interaction.per-bot.update', `bot-profile:${targetBot}`, {
          section: scopeSectionOf(section),
          written,
          cleared,
        });
        return reply.redirect(back({ saved: '1' }));
      }

      await interaction.save(next, actor);
      return reply.redirect(back({ saved: '1' }));
    } catch (err) {
      const message = failureText('saving how she talks', err);
      return reply.redirect(back({ error: message }));
    }
  });
}

/** Re-exported so the shipped language list stays a single source of truth. */
export { SHIPPED_LANGS };

const LEGAL_FIELDS: readonly { key: keyof LegalPages; name: string; hint: string }[] = [
  { key: 'notice', name: 'Legal notice', hint: 'Who answers for the website. Linked on every public page.' },
  { key: 'noticeDe', name: 'Legal notice in German', hint: 'For pages in German. Empty means the one above.' },
  {
    key: 'privacy',
    name: 'Privacy page',
    hint: 'Linked on every public page. She also names it under every question that asks a member for consent, and when somebody asks what happens to their data.',
  },
  { key: 'privacyDe', name: 'Privacy page in German', hint: 'For pages and messages in German. Empty means the one above.' },
  { key: 'disclaimer', name: 'Disclaimer', hint: 'Linked on every public page.' },
  { key: 'disclaimerDe', name: 'Disclaimer in German', hint: 'For pages in German. Empty means the one above.' },
];

/** The section "Legal pages" of the Consent page (CCB-S6-056). */
export function legalPagesSection(s: InteractionSettings, csrf: string): SafeHtml {
  const pages = s.legalPages;
  return section({
    title: 'Legal pages',
    id: 'legal-pages',
    scope: 'all',
    purpose: html`Addresses on your own website. Each has to begin with https://. What is empty is shown nowhere.${
      pages.privacy === '' && pages.privacyDe === ''
        ? ' No privacy page is named yet, so her questions about consent carry no address where a member could read the rules first.'
        : ''
    }`,
    form: {
      action: '/interaction',
      csrf,
      hidden: {
        section: 'legal',
        botScope: 'shared',
        _fields: LEGAL_FIELDS.map((f) => f.key).join(','),
        _view: '',
      },
    },
    rows: LEGAL_FIELDS.map(({ key, name, hint }) =>
      row({
        label: name,
        hint,
        control: field.text(key, pages[key], {
          placeholder: 'https://...',
          maxlength: LEGAL_ADDRESS_MAX,
          type: 'url',
          def: D.legalPages[key],
        }),
      }),
    ),
  });
}

/**
 * The rows of the consent words, for the Consent page (consent.ts), which shows them beside
 * the list of who agreed. The setting and its handler stay here, with the record they are in.
 */
export function consentWordsForm(csrf: string): FormSpec {
  return {
    action: '/interaction',
    csrf,
    hidden: {
      section: 'consent',
      botScope: 'shared',
      _fields: 'affirmations,declines,undoWindowSeconds',
      _view: '',
    },
  };
}

export function consentWordsRows(s: InteractionSettings): { rows: SafeHtml[]; advanced: SafeHtml[] } {
  const control = (name: 'affirmations' | 'declines'): Control =>
    field.text(name, list(s[name]), { def: list(D[name]) });
  return {
    rows: [
      row({
        label: 'Words that count as yes',
        hint: 'Separated by commas. Matched loosely, so "jup" and "yeah" work without listing every spelling.',
        control: control('affirmations'),
      }),
      row({
        label: 'Words that count as no',
        hint: 'Separated by commas. A no ends her question and nothing changes.',
        control: control('declines'),
      }),
    ],
    advanced: [
      row({
        label: 'How long a member may undo their last decision',
        hint: 'A member may undo their own last consent decision within this time. 0 means there is no time limit.',
        control: field.number('undoWindowSeconds', s.undoWindowSeconds, {
          min: 0,
          max: 86400,
          unit: 'seconds',
          def: D.undoWindowSeconds,
        }),
      }),
    ],
  };
}
