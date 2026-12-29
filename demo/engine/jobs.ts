/** What the queue's own work needs of the running program: the same as in src/index.ts, in the tab. */

import { bridgeSendPort } from '../../src/bot/bridge-port.js';
import { musicSendPort } from '../../src/bot/music-port.js';
import { fillPersona, type InteractionService } from '../../src/interaction/settings.js';
import { CHANNEL_BRIDGE_ID } from '../../src/plugins/channel-bridge/plugin.js';
import { MUSIC_ID, MUSIC_UPLOADS_ID } from '../../src/plugins/music/plugin.js';
import type { PluginService } from '../../src/plugins/service.js';
import { setBridgeJobDeps } from '../../src/queue/jobs/bridge.js';
import { setMusicJobDeps } from '../../src/queue/jobs/music.js';
import { status } from '../../src/web/status.js';
import { ROOT } from '../sample/world.js';
import { db } from './database.js';

export function giveJobsTheirNeeds(interaction: InteractionService, plugins: PluginService): void {
  setBridgeJobDeps(() => ({
    db,
    port: () => bridgeSendPort(),
    isEnabledFor: (bot) => plugins.isEnabledFor(bot, CHANNEL_BRIDGE_ID),
    linesFor: (bot) => {
      const s = interaction.get(bot);
      const words = s.persona[s.defaultLanguage] ?? s.persona['en'];
      return {
        lang: s.defaultLanguage,
        attributionFor: (channel, postedAt) => fillPersona(words?.bridgeAttribution ?? '', { channel, when: `${postedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC` }),
        remainderLine: (channel, n) => fillPersona(words?.bridgeMore ?? '', { channel, n }),
      };
    },
    storeMedia: null,
    maxFileBytes: () => plugins.channelBridgeSettings().maxFileBytes,
    mediaRetention: () => {
      const s = plugins.channelBridgeSettings();
      return { enabled: s.mediaRetentionEnabled, days: s.mediaRetentionDays };
    },
    mediaRoot: `${ROOT}/bridge`,
    archiveMediaRoot: `${ROOT}/media`,
  }));
  setMusicJobDeps(() => ({
    db,
    port: () => musicSendPort(),
    isEnabledFor: (bot) => plugins.isEnabledFor(bot, MUSIC_ID),
    uploadsEnabledFor: (bot) => plugins.isEnabledFor(bot, MUSIC_UPLOADS_ID),
    langFor: (bot) => interaction.get(bot).defaultLanguage,
    musicRoot: `${ROOT}/music`,
    settings: () => plugins.musicSettings(),
    onFault: (message) => status.error(message),
  }));
}
