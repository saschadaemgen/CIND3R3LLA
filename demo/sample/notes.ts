/**
 * What cannot really happen in the demo and plays a sample instead says so, in the line at the top.
 * Matched against "METHOD address body" of what was sent, the first that fits. The check wants to
 * have seen every one of them.
 */
export const NOTES: [when: string, words: string][] = [
  ['^POST /backup/run', 'Sample run: no files are saved. In the real panel this starts the backup on the server.'],
  ['^POST /bridge/(?:add|channel/connect)', 'Sample channel: nobody was contacted. In the real panel she joins it through SimpleX.'],
  ['^POST /bridge/channel/remove', 'Sample channel: nobody was told. In the real panel she leaves it.'],
  ['^POST /bridge/mappings/\\d+/now', 'Sample post: it went to no group. In the real panel it stands in the group now.'],
  ['^POST /music/tracks/\\d+/encode ', 'Sample video, not the one of this song. In the real panel it is made from your cover.'],
  ['^POST /ai/(?:test|models/refresh|runtime)', 'Sample result: no model was asked. The real panel asks your own model server.'],
  ['^POST /ai/(?:claude/|thinker)', 'Sample: nobody was asked, and nothing you type here leaves your browser. The real panel connects her to your own account at Anthropic.'],
  ['^POST /ai/knowledge/(?:upload|\\d+/reingest)', 'Read in your browser by a small sample reader. The real panel uses your own model for it.'],
  ['^POST /ai/onboarding .*action=(?:create-address|accept-contact|reject-contact|join-group|apply-face|save-words)', 'Sample: nobody was contacted. In the real panel this happens in SimpleX at once.'],
  ['^POST /capture/leave', 'Sample group: nobody was told. In the real panel she leaves it.'],
  ['^POST /approvals/\\d+/(?:approve|refuse)', 'Decided. In the real panel she tells the member in SimpleX.'],
  ['^POST /abilities/public-names/proposal/\\d+/(?:confirm|decline)', 'Decided. In the real panel she tells the member privately in SimpleX.'],
  ['^POST /terms/publish .*confirmed=yes', 'Published in the sample. In the real panel she tells the groups in SimpleX, and each member decides alone.'],
  ['^POST /login', 'In the demo everybody is let in. The real panel asks for your passkey.'],
  ['^POST /logout', 'Signed out. In the demo any name and any password let you in again.'],
];
