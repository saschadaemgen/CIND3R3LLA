/**
 * Who and what is in the demo. Every name, link, key and sentence here is made up. Read this file
 * as public text: it is shown to anybody.
 */

export const ROOT = '/srv/sample';
/** Shown wherever the panel shows its own address. `example.org` belongs to nobody and never will. */
export const ORIGIN = 'https://archive.example.org';

export const BOTS = {
  first: { slug: 'cinderella', name: 'CIND3R3LLA', wake: 'Cinderella', user: 1 },
  second: { slug: 'marigold', name: 'Marigold', wake: 'Marigold', user: 2 },
} as const;

export const GROUPS = { cafe: 4, garden: 6, workshop: 9, oldGarden: 1, helpdesk: 12 } as const;
export const GROUP_NAMES: Record<number, string> = { 4: 'Harbour Café', 6: 'Garden Club', 9: 'Workshop', 1: 'Garden Club (old)', 12: 'Help Desk' };

export const CHANNELS = [
  { id: 901, name: 'Town Notices', link: 'https://simplex.chat/c#sample-town-notices', status: 'connected', hue: 200, sign: 0 },
  { id: 902, name: 'Harbour News', link: 'https://simplex.chat/c#sample-harbour-news', status: 'connected', hue: 168, sign: 2 },
  { id: 903, name: 'Weather Desk', link: 'https://simplex.chat/c#sample-weather-desk', status: 'unknown', hue: 40, sign: 1 },
] as const;
/** What a link leads to that a visitor pastes: any link is a channel, and these are its names in turn. */
export const FOUND_CHANNELS = ['Library Corner', 'Night Market', 'Cycle Path News', 'Museum Diary', 'Ferry Times'];

export const MEMBERS = {
  alva: 'Alva', bruno: 'Bruno', carla: 'Carla', deniz: 'Deniz', ebba: 'Ebba', farid: 'Farid', greta: 'Greta', hugo: 'Hugo', ines: 'Ines', jonas: 'Jonas', kaya: 'Kaya', luca: 'Luca',
} as const;
export type Who = keyof typeof MEMBERS;
export const memberId = (w: Who): string => `sample-member-${w}`;

export const CHARACTER = 'A calm host with a quick tongue. She remembers how a room felt, answers the question first and makes the joke second.';
export const VOICE_EXAMPLES = `"hello" - "Hello. Mind the step, the cat sleeps on it."\n"Is the soup good today?" - "It is brave. Take bread with it."`;
export const CHARACTER_TWO = 'Patient and practical. Answers the question that was asked, offers the next step, and stops.';
export const ORIGIN_TEXT = `WHERE SHE COMES FROM

This is a sample text. In the real panel the operator writes here where the bot comes from and what she was made for.

She was set up one winter by the people of a small harbour town, to look after three chat groups that had grown too lively for one person. She keeps the announcements, plays the evening music and knows when the garden club meets.

She runs on a computer in the back room of the café. Nobody rents her, and nobody reads along.`;
export const ORIGIN_TEXT_TWO = `This is a sample text. She was added later, to answer the questions that come up again and again: opening hours, lost property, how to join.`;
export const WITHHELD = 'Sample text. In the real panel a rule stands here that she follows and does not tell.';

/** [days ago, hour, group, who, what they wrote, her answer]. */
export type Line = [number, number, keyof typeof GROUPS, Who, string, string?];
export const TALK: Line[] = [
  [13, 9, 'cafe', 'alva', 'Good morning. The first ferry was early, so I am too.'],
  [13, 11, 'garden', 'bruno', 'The tomatoes on the south wall are finally turning red.'],
  [13, 17, 'workshop', 'deniz', 'Does anybody have a spare 6 mm drill bit?'],
  [13, 18, 'workshop', 'farid', 'Second drawer, next to the vice. Please put it back this time.'],
  [12, 8, 'cafe', 'carla', 'Cinderella, when does the café open on Sunday?', 'At nine on Sunday, and the cinnamon rolls are gone by ten.'],
  [12, 10, 'garden', 'greta', 'Compost turned, back aching, very happy.'],
  [12, 19, 'cafe', 'hugo', 'Whoever left the blue umbrella: it is behind the counter.'],
  [11, 9, 'workshop', 'ines', 'The lathe is running again. Thank you, Farid.'],
  [11, 13, 'garden', 'jonas', 'Cinderella, how much is 14 trays of 24 seedlings?', '336 seedlings. You will need a longer table.'],
  [11, 20, 'cafe', 'kaya', 'Tonight somebody should bring the good speakers.'],
  [10, 10, 'cafe', 'luca', 'I made a list of everybody who can bake. It is a short list.'],
  [10, 15, 'garden', 'alva', 'Rain at four, sun at five. The garden approves.'],
  [10, 16, 'workshop', 'bruno', 'New rule for the workshop: whoever measures twice may cut first.'],
  [9, 9, 'cafe', 'deniz', 'Cinderella, play something quiet.', 'Paper Boats, by The Quiet Lanterns. Enjoy the slow start.'],
  [9, 12, 'garden', 'ebba', 'The bees have moved into the new house and like the balcony.'],
  [9, 18, 'cafe', 'farid', 'Chess at seven, the usual table.'],
  [8, 8, 'workshop', 'greta', 'I found the missing chisel. It was in the flour. Do not ask.'],
  [8, 14, 'cafe', 'hugo', 'Has anybody seen the sunset from the new pier yet?'],
  [8, 21, 'garden', 'ines', 'Cinderella, what day is the plant swap?', 'Saturday at ten, by the old greenhouse. Bring labels.'],
  [7, 9, 'cafe', 'jonas', 'The new roast is strong enough to stand the spoon in.'],
  [7, 12, 'garden', 'kaya', 'Three volunteers for the hedge on Friday, please.'],
  [7, 17, 'workshop', 'luca', 'The boat model floats. The boat model also sinks.'],
  [6, 10, 'cafe', 'alva', 'Cinderella, what is the time in Lisbon?', 'Ten past ten in Lisbon, the same as at our tower clock.'],
  [6, 13, 'garden', 'bruno', 'We have more pumpkins than people.'],
  [6, 19, 'cafe', 'carla', 'Thank you all for last night. The room was full and nobody wanted to go home.'],
  [5, 9, 'workshop', 'deniz', 'Glue takes a day to dry. I know that now.'],
  [5, 15, 'garden', 'ebba', 'Seed swap box is by the door. Take one, leave one.'],
  [5, 20, 'cafe', 'farid', 'Cinderella, can you publish my posts?', 'I can. Everything you write from now on would be public in the stream. Shall I?'],
  [4, 9, 'cafe', 'greta', 'Somebody has repaired the bell over the door. It sings now.'],
  [4, 12, 'garden', 'hugo', 'Frost tonight. Cover the lemons.'],
  [4, 18, 'workshop', 'ines', 'Open evening on Thursday. Bring something broken.'],
  [3, 8, 'cafe', 'jonas', 'Cinderella, who is the best baker in town?', 'I have seen the list Luca made. I am staying out of it.'],
  [3, 14, 'garden', 'kaya', 'The lemons made it. So did I.'],
  [3, 20, 'cafe', 'luca', 'Third place at the quiz, out of three. We were proud anyway.'],
  [2, 9, 'workshop', 'alva', 'A visitor asked if the workshop is a museum. I said: some days.'],
  [2, 13, 'garden', 'bruno', 'Cinderella, how long do sunflowers need?', 'About eighty days from seed to flower. Give them the south wall and a little patience.'],
  [2, 19, 'cafe', 'carla', 'Soup night tomorrow. Bring a bowl and a story.'],
  [1, 9, 'cafe', 'deniz', 'The ferry brought four crates of oranges. Come and take some.'],
  [1, 12, 'garden', 'ebba', 'First crocus. In December. I will not say a word.'],
  [1, 16, 'workshop', 'farid', 'Thursday was lovely: eleven repairs, two apologies, one new clock.'],
  [1, 20, 'cafe', 'greta', 'Cinderella, when does the music start?', 'At eight, as soon as the soup is gone. I have picked something slow for the beginning.'],
];
/** What was written today, in shares of the hours that are over. */
export const TODAY: [number, keyof typeof GROUPS, Who, string, string?][] = [
  [0.1, 'cafe', 'hugo', 'Good morning, harbour. Two degrees and a very pink sky.'],
  [0.22, 'garden', 'ines', 'The greenhouse is warm, the kettle is on.'],
  [0.4, 'cafe', 'jonas', 'Cinderella, is there soup today?', 'Pumpkin, from noon. Bruno counted the pumpkins, so there will be soup until spring.'],
  [0.62, 'workshop', 'kaya', 'The new clock is four minutes ahead and everybody loves it.'],
  [0.86, 'cafe', 'luca', 'Cinderella, are you awake?', 'Always. Somebody has to keep an eye on the kettle.'],
];

/**
 * One conversation of six turns with two members (CCB-S6-058), a minute apart: who, how they speak
 * to her, what they say, and her answer.
 */
export const CONVERSATION: [Who, 'name' | 'reply', string, string][] = [
  ['carla', 'name', 'Cinderella, what shall I bring to the open evening?', 'Something broken. The lamp from your window counts.'],
  ['carla', 'reply', 'It is not broken, it only flickers.', 'Then it is a lamp with opinions. Bring it, Farid likes a discussion.'],
  ['carla', 'name', 'Cinderella, and what do I bring to eat?', 'Bread. There is soup for thirty and bread for nine.'],
  ['bruno', 'reply', 'I can bake two loaves.', 'Then it is bread for fifteen, and you are on the list Luca made.'],
  ['bruno', 'reply', 'What list?', 'Everybody who can bake. It was a short one until now.'],
  ['carla', 'reply', 'I will bring butter and stay out of it.', 'A wise choice. Seven on Thursday, the door beside the vice.'],
];

export const CHANNEL_POSTS: { channel: 0 | 1; days: number; hour: number; text: string; picture?: number }[] = [
  { channel: 0, days: 6, hour: 9, text: 'The library opens until eight on Wednesdays from this week on.' },
  { channel: 1, days: 5, hour: 7, text: 'The small pier is closed until Friday while the planks are changed.', picture: 210 },
  { channel: 0, days: 3, hour: 10, text: 'Winter market on the square, Saturday from ten to six. Stalls are still free for clubs.', picture: 24 },
  { channel: 1, days: 2, hour: 6, text: 'The early ferry leaves at 6:40 again.' },
  { channel: 0, days: 1, hour: 11, text: 'The tower clock has been set. Please set yours.' },
  { channel: 1, days: 0, hour: 1, text: 'Calm sea today and a light wind from the west.', picture: 186 },
];

export const SONGS = [
  { name: 'Paper Boats', artist: 'The Quiet Lanterns', album: 'Small Hours', genre: 'ambient', key: 220, beat: 0.5, hue: 200, seconds: 26 },
  { name: 'Slow Tram Home', artist: 'Odd Weather', album: 'Timetable', genre: 'lo-fi', key: 196, beat: 0.42, hue: 34, seconds: 24 },
  { name: 'First Snow in April', artist: 'Mirrow Fields', album: 'Seasons, Mostly', genre: 'folk', key: 261.6, beat: 0.36, hue: 160, seconds: 24 },
  { name: 'Lights on the Pier', artist: 'The Quiet Lanterns', album: 'Small Hours', genre: 'ambient', key: 174.6, beat: 0.55, hue: 288, seconds: 26 },
  { name: 'Tin Roof Dance', artist: 'Copper and Rain', album: null, genre: 'swing', key: 293.7, beat: 0.26, hue: 12, seconds: 20 },
  { name: 'Winter market, this Saturday', artist: 'Harbour Café', album: null, genre: null, key: 330, beat: 0.3, hue: 110, seconds: 9, kind: 'spot' as const },
];

export const DOCUMENTS: { title: string; file: string; grant: boolean; text: string }[] = [
  {
    title: 'House rules of the Harbour Café', file: 'house-rules.md', grant: true,
    text: `# House rules of the Harbour Café\n\nThe café opens at eight on weekdays and at nine on Saturdays and Sundays. It closes at ten in the evening.\n\n## Lost property\n\nWhatever is found is kept behind the counter for thirty days. After that it goes to the winter market.\n\n## Music\n\nMusic is played from eight in the evening. Requests are welcome, the last one at half past nine.\n\n## Children and dogs\n\nBoth are welcome. Both should be kept away from the cinnamon rolls until the owner says otherwise.`,
  },
  {
    title: 'Garden calendar', file: 'garden-calendar.md', grant: true,
    text: `# Garden calendar\n\n## Spring\n\nSow tomatoes indoors in March. Plant them out after the middle of May, when the nights are safe.\n\n## Summer\n\nWater in the morning. The south wall needs twice as much as the rest.\n\n## Autumn\n\nPumpkins are harvested before the first frost. Compost is turned in October.\n\n## Winter\n\nCover the lemon trees as soon as frost is announced. Prune the apple trees in February.`,
  },
  {
    title: 'Workshop: tools and who may use them', file: 'workshop-tools.md', grant: false,
    text: `# Workshop: tools and who may use them\n\nHand tools are free for everybody. The lathe and the band saw need a short introduction by one of the two people whose names hang on the door.\n\nBorrowed tools come back within a week.`,
  },
];

export const COINS = [
  { symbol: 'HRB', name: 'Harbour Coin', id: 'sample-harbour-coin', chain: 'ethereum', contract: '0x0000000000000000000000000000000000000a11', source: 'manual', price: 1.27 },
  { symbol: 'LMN', name: 'Lemon', id: 'sample-lemon', chain: null, contract: null, source: 'resolved', price: 0.0431 },
  { symbol: 'TEA', name: 'Tea Leaf', id: 'sample-tea-leaf', chain: 'ethereum', contract: '0x0000000000000000000000000000000000000b22', source: 'member-choice', price: 18.4 },
] as const;
