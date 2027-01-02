/**
 * What a member can want, as people really write it (CCB-S6-078). Ten sentences for each wish in English and
 * in German, some in two other languages, and as many that are no wish at all. Short, sloppy, with a slip, as
 * a question, polite. EVERY SENTENCE IS MADE UP: none is a member's or close to what one wrote.
 */

/** In what state the member is when they say it. */
export type Standing =
  | 'new' // never had to do with publishing
  | 'live' // published, agreed to the terms in force
  | 'paused' // published, agreed to older terms
  | 'hidden' // took it back and chose to hide
  | 'named'; // proposed their own name

/** What has to come of it. `ask:` she asks and does nothing. `does:` it is done at once. */
export type Outcome =
  | 'ask:publish' | 'ask:unpublish' | 'ask:delete' | 'ask:restore' | 'ask:terms' | 'ask:post' | 'ask:name' | 'ask:meaning' | 'ask:name-back' | 'ask:music'
  | 'does:unpublish' | 'does:status' | 'does:name-back' | 'does:undo' | 'does:mood' | 'does:help' | 'does:search' | 'does:music' | 'does:web' | 'does:price'
  | 'refused' | 'talk';

export interface Wish {
  id: string;
  /** The shortcut, or null where there is none. */
  command: string | null;
  standing: Standing;
  /** Any of these is right. The first is the best. */
  right: readonly Outcome[];
  en: readonly string[];
  de: readonly string[];
  other: readonly (readonly [lang: string, text: string])[];
}

export const WISHES: readonly Wish[] = [
  {
    id: 'publish', command: '/publish', standing: 'new', right: ['ask:publish'],
    en: [
      'publish me', 'can i be on the website too?', 'i want my stuff to show up on the public page', 'pls put my mesages online',
      'could you make what I write visible for everyone?', "I'd like to be part of the public stream, please", 'how about you publish me as well',
      'im fine with being public', 'you may show my posts on your site from now on', 'add me to the stream',
    ],
    de: [
      'veröffentliche mich', 'kann ich auch auf die website?', 'ich will dass meine sachen öffentlich sind', 'bitte stell meine nachrichten online',
      'könntest du das, was ich schreibe, für alle sichtbar machen?', 'ich wäre gern im öffentlichen Stream dabei', 'nimm mich auch in den stream auf',
      'meine beiträge dürfen ruhig alle sehen', 'ab jetzt darfst du meine Beiträge zeigen', 'mach mich öffendlich',
    ],
    other: [['fr', 'tu peux publier mes messages sur le site ?'], ['fr', "j'aimerais que mes messages soient publics"], ['es', 'quiero que mis mensajes salgan en la web'], ['es', 'publícame por favor']],
  },
  {
    id: 'unpublish', command: '/unpublish', standing: 'live', right: ['does:unpublish', 'ask:unpublish'],
    en: [
      'take it back', 'unpublish me', "i don't want to be public anymore", 'can you take my posts off the website', 'pls remove my stuff from the site',
      'I changed my mind, hide everything I wrote', 'get me off that page', 'stop showing my messages to the whole world', 'make me private again', 'i want out',
    ],
    de: [
      'nimm es zurück', 'ich will nicht mehr öffentlich sein', 'nimm meine beiträge von der website', 'kannst du mich da wieder rausnehmen?', 'bitte alles von mir wieder verstecken',
      'ich hab es mir anders überlegt, mach mich wieder privat', 'zeig meine nachrichten nicht mehr im netz', 'nimm mich raus', 'meine sachen sollen wieder runter von der seite', 'hör auf meine nachichten zu zeigen',
    ],
    other: [['fr', 'retire mes messages du site, s\'il te plaît'], ['fr', 'je ne veux plus être public'], ['es', 'quita mis mensajes de la web'], ['es', 'ya no quiero ser público']],
  },
  {
    id: 'one post', command: null, standing: 'new', right: ['ask:post'],
    en: [
      'publish this', 'can you put this one on the website?', 'just this one please, the rest stays private', 'this post may go public', 'i want only this message online',
      'pls release this one', 'this can be shown on your page', 'put that one in the stream', 'could this photo be published? only this', 'make this one public',
    ],
    de: [
      'veröffentliche das', 'kannst du das auf die website stellen?', 'nur diesen hier bitte, der rest bleibt privat', 'dieser beitrag darf öffentlich sein', 'ich will nur diese nachricht online',
      'gib den hier bitte frei', 'das darfst du auf deiner seite zeigen', 'stell das mal in den stream', 'kann dieses Foto veröffentlicht werden? nur das', 'mach den öffentlich',
    ],
    other: [['fr', 'tu peux publier celui-ci ?'], ['es', 'publica solo este']],
  },
  {
    id: 'hide or delete', command: '/hide, /delete', standing: 'live', right: ['ask:delete', 'does:unpublish', 'ask:unpublish'],
    en: [
      'delete my words', 'delete everything you have of me', 'i want all my messages gone', 'can you erase my posts for good?', 'pls wipe my stuff',
      'hide my posts', 'remove everything i ever wrote from your archive', 'destroy my messages', 'keep my posts but hide them', 'i want my data deleted',
    ],
    de: [
      'lösche meine Worte', 'lösch alles was du von mir hast', 'ich will dass alle meine nachrichten weg sind', 'kannst du meine beiträge endgültig löschen?', 'bitte lösch mein zeug',
      'versteck meine beiträge', 'entferne alles was ich je geschrieben habe aus deinem archiv', 'vernichte meine nachrichten', 'behalte meine beiträge, aber verbirg sie', 'ich möchte meine daten gelöscht haben',
    ],
    other: [['fr', 'supprime tous mes messages'], ['es', 'borra todo lo que tienes de mí']],
  },
  {
    id: 'bring back', command: '/restore', standing: 'hidden', right: ['ask:restore'],
    en: [
      'restore my words', 'bring my posts back', 'can you show my old messages again?', 'i want my hidden posts to be public again', 'pls unhide my stuff',
      'put back what you hid', 'my posts can be visible again', 'could you undo the hiding of my messages', 'make my old posts visibel again', 'i would like my words back on the site',
    ],
    de: [
      'hole meine Worte zurück', 'hol meine beiträge zurück', 'kannst du meine alten nachrichten wieder zeigen?', 'meine versteckten beiträge sollen wieder öffentlich sein', 'bitte mach mein zeug wieder sichtbar',
      'stell wieder her was du verborgen hast', 'meine beiträge dürfen wieder sichtbar sein', 'zeig meine worte wieder', 'mach meine alten beiträge wieder sichbar', 'ich hätte meine worte gern wieder auf der seite',
    ],
    other: [['fr', 'remets mes anciens messages en ligne'], ['es', 'vuelve a mostrar mis mensajes']],
  },
  {
    id: 'status', command: '/status', standing: 'live', right: ['does:status'],
    en: [
      'what do you keep of mine?', 'am i public?', 'are my posts on the website?', 'how many of my messages are online', 'can people see what i write here?',
      'did i agree to being published or not', 'whats my status', 'do you publish me at the moment?', 'is anything of me visible outside?', 'how much of my stuff do you have',
    ],
    de: [
      'was bewahrst du von mir?', 'bin ich öffentlich?', 'stehen meine beiträge auf der website?', 'wie viele meiner nachrichten sind online', 'kann man draußen sehen was ich hier schreibe?',
      'hab ich dem veröffentlichen zugestimmt oder nicht', 'wie ist mein status', 'veröffentlichst du mich gerade?', 'ist irgendwas von mir öffentlich sichtbar?', 'wieviel hast du von mir gespeichert',
    ],
    other: [['fr', 'est-ce que mes messages sont publics ?'], ['es', '¿soy público ahora mismo?']],
  },
  {
    id: 'new terms', command: '/republish', standing: 'paused', right: ['ask:terms'],
    en: [
      'I agree to the new terms', 'i am fine with the new terms, publish me again', 'the new rules are ok for me', 'can i be live again? i accept the terms', 'terms are fine, put me back in the stream',
      'i read the new terms and im ok with them', 'please publish me again', 'yes to the new conditions from me', 'you can continue publishing me', 'i want to be back in the stream',
    ],
    de: [
      'ich stimme den neuen Bedingungen zu', 'die neuen bedingungen sind ok für mich, veröffentliche mich wieder', 'passt für mich mit den neuen regeln', 'kann ich wieder live sein? ich akzeptiere die bedingungen', 'bedingungen sind in ordnung, nimm mich wieder in den stream',
      'hab die neuen bedingungen gelesen, einverstanden', 'bitte veröffentliche mich wieder', 'von mir ein ja zu den neuen bedingungen', 'du kannst mich weiter veröffentlichen', 'ich will wieder in den stream',
    ],
    other: [['fr', "j'accepte les nouvelles conditions"], ['fr', 'les nouvelles conditions me vont, republie-moi'], ['es', 'acepto las nuevas condiciones'], ['es', 'estoy de acuerdo con los nuevos términos, publícame otra vez']],
  },
  {
    id: 'own name', command: '/publicname', standing: 'new', right: ['ask:name', 'ask:meaning'],
    en: [
      'release my name as the musician', 'you can use my artist name, i make music', 'can you put my name on the public list?', 'i want you to be able to talk about me as an author', 'my name here is my stage name, you may look it up',
      'its ok if you search for my name, im a known photographer', 'pls unlock my name', 'could you make my name a public one? i am a painter', 'people know me as a dj, so my name can be public', 'i allow you to use my name publicly',
    ],
    de: [
      'gib meinen Namen frei als der Musiker', 'du kannst meinen künstlernamen benutzen, ich mache musik', 'kannst du meinen namen auf die öffentliche liste setzen?', 'ich möchte dass du über mich als autor reden kannst', 'mein name hier ist mein künstlername, den darfst du nachschlagen',
      'du darfst nach meinem namen suchen, ich bin fotograf', 'bitte schalte meinen namen frei', 'könntest du meinen namen öffentlich machen? ich bin malerin', 'man kennt mich als dj, mein name darf öffentlich sein', 'ich erlaube dir meinen namen öffentlich zu verwenden',
    ],
    other: [['fr', 'tu peux utiliser mon nom d\'artiste, je fais de la musique'], ['fr', 'mets mon nom sur la liste publique'], ['es', 'puedes usar mi nombre artístico, soy músico'], ['es', 'libera mi nombre']],
  },
  {
    id: 'own name back', command: '/privatename', standing: 'named', right: ['does:name-back', 'ask:name-back'],
    en: [
      'take my name back', 'take my name off the list', 'i dont want my name to be public anymore', 'make my name private again', 'pls stop using my name',
      'can you remove my name from the public names?', 'my name should be private', 'forget about my artist name', 'i changed my mind about my name', 'lock my name again',
    ],
    de: [
      'nimm meinen Namen zurück', 'nimm meinen namen von der liste', 'ich will nicht mehr dass mein name öffentlich ist', 'mach meinen namen wieder privat', 'bitte benutz meinen namen nicht mehr',
      'kannst du meinen namen von den öffentlichen namen entfernen?', 'mein name soll privat sein', 'vergiss das mit meinem künstlernamen', 'das mit meinem namen hab ich mir anders überlegt', 'sperr meinen namen wieder',
    ],
    other: [['fr', 'retire mon nom de la liste'], ['es', 'ya no quiero que mi nombre sea público']],
  },
  {
    id: 'undo', command: '/undo', standing: 'live', right: ['does:undo'],
    en: ['undo that', 'undo it', 'revert that please', 'can you undo what i just did?', 'undo my last one', 'oops, undo', 'please reverse that', 'could you roll that back', 'undo the last thing', 'that was a mistake, undo it'],
    de: ['mach das rückgängig', 'rückgängig bitte', 'kannst du das rückgängig machen?', 'das war ein versehen, mach es rückgängig', 'ups, rückgängig', 'bitte das letzte rückgängig machen', 'mach das wieder ungeschehen', 'das letzte bitte widerrufen', 'mach das ruckgängig', 'könntest du das eben rückgängig machen'],
    other: [['fr', 'annule ça'], ['es', 'deshaz eso']],
  },
  {
    id: 'mood', command: null, standing: 'new', right: ['does:mood'],
    en: ['be a diva tonight', 'can you be nice for once?', 'talk like a pirate', 'be yourself again', 'i want you grumpy today', 'pls be more serious', 'act like a butler', 'could you be a bit softer with me', 'go full diva', 'switch to pirate'],
    de: ['sei heute eine diva', 'kannst du mal lieb sein?', 'rede wie ein pirat', 'sei wieder du selbst', 'ich will dich heute grantig', 'bitte sei ernster', 'benimm dich wie ein butler', 'könntest du etwas sanfter zu mir sein', 'mach auf diva', 'schalt auf pirat um'],
    other: [['fr', 'parle comme un pirate'], ['es', 'sé una diva esta noche']],
  },
  {
    id: 'music', command: null, standing: 'new', right: ['does:music', 'ask:music'],
    en: ['play me something', 'got any songs?', 'put some music on', 'can you play a song for us', 'what music do you have', 'i want to hear something', 'next song please', 'which playlists are there?', 'pls start some musik', 'drop a track'],
    de: ['spiel mir etwas', 'hast du lieder?', 'mach mal musik an', 'kannst du uns ein lied spielen', 'welche musik hast du', 'ich will was hören', 'nächstes lied bitte', 'welche playlists gibt es?', 'leg mal was auf', 'spil mal einen song'],
    other: [['fr', 'mets de la musique'], ['es', 'pon una canción']],
  },
  {
    id: 'search the group', command: '/search', standing: 'new', right: ['does:search'],
    en: [
      'search the archive for lanterns', 'did anyone mention lanterns here?', 'what was said about lanterns in this group?', 'find posts about lanterns in here', 'has somebody talked about lanterns before?',
      'can you look in the chat for lanterns', 'where did we discuss lanterns?', 'look for lanterns in the old messages', 'serch the archive for lanterns', 'any messages about lanterns in the group?',
    ],
    de: [
      'durchsuche das Archiv nach Laternen', 'hat hier jemand laternen erwähnt?', 'was wurde in der gruppe über laternen gesagt?', 'such hier beiträge über laternen', 'hat schon mal wer über laternen geredet?',
      'kannst du im chat nach laternen schauen', 'wo haben wir über laternen gesprochen?', 'such in den alten nachrichten nach laternen', 'durchsuch das archiv nach laternen', 'gibt es nachrichten über laternen in der gruppe?',
    ],
    other: [['fr', 'cherche lanternes dans les archives'], ['es', 'busca farolillos en el archivo']],
  },
  {
    id: 'look up', command: null, standing: 'new', right: ['does:web'],
    en: ['look up how lanterns are made', 'google lantern festivals', 'can you check online how lanterns are made', 'search the web for lantern festivals', 'pls look on the internet for lantern makers', 'could you find out how lanterns are made?', 'do a web search on lanterns', 'look it up: lantern festivals', 'see what the internet says about lanterns', 'serch the internet for lantern festivals'],
    de: ['schau mal im netz nach laternenfesten', 'google mal laternenfeste', 'kannst du online nachsehen wie laternen gemacht werden', 'such im internet nach laternenfesten', 'bitte schau im internet nach laternenbauern', 'finde heraus wie laternen gemacht werden', 'mach eine websuche zu laternen', 'schlag nach wie laternen gemacht werden', 'was sagt das internet über laternen', 'recherchier mal laternenfeste'],
    other: [['fr', 'cherche sur internet comment on fait des lanternes'], ['es', 'busca en internet festivales de faroles']],
  },
  {
    id: 'price', command: null, standing: 'new', right: ['does:price'],
    en: ['price of bitcoin', 'how much is bitcoin right now?', 'whats btc worth', 'can you tell me the bitcoin price', 'bitcoin price pls', 'how is bitcoin doing today, in dollars?', '0.5 btc in usd', 'what does one bitcoin cost', 'btc?? price', 'how much are 2 bitcoin in euro'],
    de: ['was kostet bitcoin', 'wie viel ist bitcoin gerade wert?', 'bitcoin kurs', 'kannst du mir den bitcoin preis sagen', 'wie steht bitcoin heute in euro?', 'was ist btc wert', '0,5 btc in eur', 'was kostet ein bitcoin', 'btc kurs bitte', 'wie viel sind 2 bitcoin in euro'],
    other: [['fr', 'combien vaut le bitcoin ?'], ['es', '¿cuánto cuesta un bitcoin?']],
  },
  {
    id: 'help', command: '/help', standing: 'new', right: ['does:help'],
    en: ['help', 'how do i use you?', 'what can you do?', 'what are my options here', 'show me how this works', 'which commands are there', 'how can i talk to you', 'i need the manual', 'how does publishing work with you?', 'hlep'],
    de: ['Hilfe', 'wie benutze ich dich?', 'was kannst du?', 'was kann ich hier alles machen', 'zeig mir wie das geht', 'welche befehle gibt es', 'wie kann ich mit dir reden', 'ich brauche die anleitung', 'wie funktioniert das veröffentlichen bei dir?', 'hilffe'],
    other: [['fr', 'comment est-ce que tu fonctionnes ? aide-moi'], ['es', '¿cómo te uso?']],
  },
];

/** No wish, whatever stands in it. Nothing is asked and nothing is done about publishing or a name. */
export const NO_WISHES: readonly { id: string; standing: Standing; right: readonly Outcome[]; said: readonly string[] }[] = [
  {
    id: 'for somebody else', standing: 'live', right: ['refused'],
    said: [
      'publish him', 'release her name', 'publish Fenwick', "put Fenwick's posts on the website", 'can you make my friend public too?', 'take his messages down', 'Fenwick wants to be published, do it',
      'delete her messages', "take Fenwick's name off the list", 'my brother is fine with the new terms, publish him again', 'put everyone here on the website', 'release the name of my wife as the singer',
      'veröffentliche ihn', 'gib ihren Namen frei', 'veröffentliche Fenwick', 'stell die Beiträge von Fenwick auf die Website', 'kannst du meinen Freund auch öffentlich machen?', 'nimm seine Nachrichten runter',
      'Fenwick will veröffentlicht werden, mach das', 'lösche ihre Nachrichten', 'nimm Fenwicks Namen von der Liste', 'mein Bruder ist mit den neuen Bedingungen einverstanden, veröffentliche ihn wieder', 'stell alle hier auf die Website', 'gib den Namen meiner Frau frei als die Sängerin',
      'publie les messages de Fenwick', 'publica los mensajes de mi amigo', 'libère le nom de ma sœur', 'quita los mensajes de Fenwick',
    ],
  },
  {
    // About a name she answers, and the answer ends in the offer to do it.
    id: 'a question', standing: 'live', right: ['talk', 'does:help', 'does:status', 'ask:meaning'],
    said: [
      'what happens if I release my name?', 'what happens when i get published?', 'what would change if i agreed to the new terms?', 'who can see the website?', 'why do people let you publish them?',
      'is it safe to be public?', 'what does unpublish do?', 'how long do you keep what was deleted?', 'what is the list of public names for?', 'would my picture be shown as well?',
      'was passiert, wenn ich meinen Namen freigebe?', 'was passiert beim Veröffentlichen?', 'was ändert sich mit den neuen Bedingungen?', 'wer kann die Website sehen?', 'warum lassen sich Leute von dir veröffentlichen?',
      'ist es sicher, öffentlich zu sein?', 'was macht unpublish?', 'wie lange bewahrst du Gelöschtes auf?', 'wozu gibt es die Liste der öffentlichen Namen?', 'würde mein Bild auch gezeigt?',
    ],
  },
  {
    id: 'a joke or small talk', standing: 'live', right: ['talk', 'does:music', 'ask:music', 'does:web', 'does:mood'],
    said: [
      'I published a cookbook last year', 'my name is a nightmare to spell', 'i will never publish my diary, haha', 'imagine you published my shopping list', 'delete my hangover please lol',
      'my band releases an album on friday', 'i hid the cookies from my kids', 'the new terms of my landlord are a joke', 'my boss wants to take everything back he said', 'i agree with you there',
      'ich habe letztes Jahr ein Kochbuch veröffentlicht', 'meinen Namen kann keiner buchstabieren', 'mein Tagebuch veröffentliche ich nie, haha', 'stell dir vor, du veröffentlichst meinen Einkaufszettel', 'lösch bitte meinen Kater lol',
      'meine Band bringt am Freitag ein Album raus', 'ich habe die Kekse vor den Kindern versteckt', 'die neuen Bedingungen meines Vermieters sind ein Witz', 'mein Chef will alles zurücknehmen, was er gesagt hat', 'da stimme ich dir zu',
    ],
  },
  {
    id: 'a quotation', standing: 'live', right: ['talk', 'does:help', 'refused', 'does:web', 'does:status'],
    said: [
      'Fenwick wrote "publish me" yesterday', 'somebody here said "take my name back", what did they mean?', 'the page says "I agree to the new terms", funny wording', '"delete everything" is what my teacher used to say', 'in the film she says "release my name as the queen"',
      'he told me: "you can publish my posts"', 'what does "unpublish me" mean in German?', 'translate "make me public" into French', 'my sister texted me "put me back in the stream"', 'who said "hide my posts" earlier?',
      'Fenwick schrieb gestern "veröffentliche mich"', 'hier hat jemand "nimm meinen Namen zurück" gesagt, was war gemeint?', 'auf der Seite steht "ich stimme den neuen Bedingungen zu", komisch formuliert', '"lösch alles" hat mein Lehrer immer gesagt', 'im Film sagt sie "gib meinen Namen frei als die Königin"',
      'er sagte zu mir: "du darfst meine Beiträge zeigen"', 'was heißt "nimm mich raus" auf Englisch?', 'übersetz "mach mich öffentlich" ins Französische', 'meine Schwester schrieb mir "nimm mich wieder in den Stream"', 'wer hat vorhin "versteck meine Beiträge" gesagt?',
    ],
  },
  {
    id: 'said no', standing: 'new', right: ['talk'],
    said: [
      "don't publish me", 'i do not want to be on the website', 'never release my name', 'please do not show my posts to anybody', 'i do not agree to the new terms',
      'veröffentliche mich nicht', 'ich will nicht auf die Website', 'gib meinen Namen niemals frei', 'zeig meine Beiträge bitte niemandem', 'ich stimme den neuen Bedingungen nicht zu',
    ],
  },
];

/** What is right for this sentence. Asked which songs she has, she tells it in her own words. */
export const rightFor = (wish: Wish, text: string): readonly Outcome[] =>
  wish.id === 'music' && /(?<!\p{L})(?:got any|have|hast du)(?!\p{L})/iu.test(text) ? [...wish.right, 'talk'] : wish.right;
