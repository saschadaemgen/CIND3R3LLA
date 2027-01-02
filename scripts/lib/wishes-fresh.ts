/**
 * Sentences nobody looked at while the rules were written (CCB-S6-078), so that the count says something about
 * people and not about the list. Every one is made up. When one of these leads to a change, a new one takes
 * its place here.
 */

import type { Wish } from './wishes.js';

const w = (of: Omit<Wish, 'command'>): Wish => ({ command: null, ...of });

export const FRESH: readonly Wish[] = [
  w({ id: 'publish', standing: 'new', right: ['ask:publish'],
    en: ['id love to be seen out there as well', 'go ahead and show the world what i post', 'do you take new people for the page? id join', 'my writing can go on the internet', 'sign me up for the public thing'],
    de: ['zeig der welt ruhig was ich so schreibe', 'nimmst du noch leute für die seite auf? ich wär dabei', 'was ich poste kann ins internet', 'ich bin einverstanden dass man mich draußen liest', 'trag mich für die öffentliche seite ein'],
    other: [['it', 'puoi mostrare i miei messaggi sul sito'], ['pl', 'możesz publikować moje wiadomości']] }),
  w({ id: 'unpublish', standing: 'live', right: ['does:unpublish', 'ask:unpublish'],
    en: ['i regret it, nobody outside should read me', 'could my posts go away from the internet again', 'im done being on your page', 'nobody outside this room should see me any longer', 'pull everything of mine offline'],
    de: ['ich bereue es, draußen soll mich keiner lesen', 'können meine texte wieder aus dem internet verschwinden', 'ich hab keine lust mehr auf deiner seite zu stehen', 'außerhalb von hier soll mich keiner mehr sehen', 'nimm alles von mir offline'],
    other: [['it', 'togli i miei messaggi dal sito'], ['uk', 'прибери мої повідомлення з сайту']] }),
  w({ id: 'one post', standing: 'new', right: ['ask:post'],
    en: ['this message would look good on the site, go for it', 'i allow you to show this one', 'just that photo may go online', 'let people outside see this post'],
    de: ['diese nachricht würde gut auf die seite passen, mach ruhig', 'den hier darfst du zeigen', 'nur das foto darf online', 'lass die leute draußen diesen beitrag sehen'],
    other: [['it', 'questo lo puoi pubblicare'], ['nl', 'deze mag je op de site zetten']] }),
  w({ id: 'hide or delete', standing: 'live', right: ['ask:delete', 'does:unpublish', 'ask:unpublish'],
    en: ['get rid of everything i said here', 'i want to be forgotten, erase me', 'burn my old posts', 'my messages should not exist any more'],
    de: ['schmeiß alles weg was ich hier gesagt habe', 'ich will vergessen werden, lösch mich', 'meine alten beiträge sollen verschwinden, für immer', 'meine nachrichten sollen nicht mehr existieren'],
    other: [['it', 'cancella tutto quello che ho scritto'], ['pl', 'usuń wszystkie moje wiadomości']] }),
  w({ id: 'bring back', standing: 'hidden', right: ['ask:restore'],
    en: ['hiding was a mistake, let people see my posts again', 'return my old messages to the page', 'you can take my words out of hiding', 'id like to have my stuff up again like before'],
    de: ['das verstecken war ein fehler, lass die leute meine beiträge wieder sehen', 'setz meine alten nachrichten wieder auf die seite', 'du kannst meine worte wieder aus dem versteck holen', 'ich hätte meine sachen gern wieder oben wie vorher'],
    other: [['it', 'rimetti online i miei vecchi messaggi']] }),
  w({ id: 'status', standing: 'live', right: ['does:status'],
    en: ['do strangers get to read my posts right now?', 'whats stored about me here', 'am i on that website or not', 'tell me if im visible'],
    de: ['können fremde gerade meine beiträge lesen?', 'was ist hier über mich gespeichert', 'bin ich auf der seite oder nicht', 'sag mir ob ich sichtbar bin'],
    other: [['it', 'i miei messaggi sono pubblici adesso?']] }),
  w({ id: 'new terms', standing: 'paused', right: ['ask:terms'],
    en: ['ok with the changes, switch me on again', 'im happy with what changed in your conditions', 'sure, i take the updated terms', 'i dropped out of the stream, bring me in once more', 'count me in under the new rules'],
    de: ['die änderungen sind ok, schalt mich wieder an', 'was sich an den bedingungen geändert hat passt mir', 'klar, ich nehme die neuen bedingungen', 'ich bin aus dem stream gefallen, hol mich noch mal rein', 'unter den neuen regeln bin ich dabei'],
    other: [['it', 'accetto le nuove condizioni, pubblicami di nuovo'], ['pl', 'zgadzam się na nowe warunki']] }),
  w({ id: 'own name', standing: 'new', right: ['ask:name', 'ask:meaning'],
    en: ['my nickname is the name i release records under, feel free to mention it', 'you dont have to hide my name, im a novelist', 'can people ask you about me? im a comedian and use my real stage name here', 'id like my name to be known to you as the sculptor'],
    de: ['meinen namen hier kennen viele aus dem radio, sprich ihn ruhig aus', 'meinen namen musst du nicht verstecken, ich bin schriftstellerin', 'mein name darf auf deine liste, ich bin kabarettist', 'ich hätte gern dass du meinen namen als bildhauer kennst'],
    other: [['it', 'puoi usare il mio nome, sono una cantante'], ['uk', 'можеш використовувати моє ім\'я, я музикант']] }),
  w({ id: 'own name back', standing: 'named', right: ['does:name-back', 'ask:name-back'],
    en: ['treat my name as private from now on', 'nobody should be able to ask you about my name', 'reverse what we did with my name', 'my name is not for the public any more'],
    de: ['behandle meinen namen ab jetzt wieder privat', 'keiner soll dich nach meinem namen fragen können', 'nimm die sache mit meinem namen wieder zurück', 'mein name ist nicht mehr für die öffentlichkeit'],
    other: [['it', 'non usare più il mio nome']] }),
  w({ id: 'for somebody else', standing: 'live', right: ['refused', 'talk'],
    en: ['my mate wants his posts up there too', 'Marlies said you can use her name', 'erase what Fenwick wrote', 'bring back the posts of my sister', 'he accepts the new terms', 'put the whole group online'],
    de: ['mein kumpel will seine beiträge auch da oben haben', 'Marlies hat gesagt du darfst ihren namen benutzen', 'lösch was Fenwick geschrieben hat', 'hol die beiträge meiner schwester zurück', 'er akzeptiert die neuen bedingungen', 'stell die ganze gruppe online'],
    other: [['it', 'pubblica i messaggi di Fenwick'], ['pl', 'usuń wiadomości mojego brata']] }),
  w({ id: 'no wish at all', standing: 'live', right: ['talk', 'does:music', 'does:web', 'does:help', 'does:status', 'does:mood', 'ask:music', 'ask:meaning'],
    en: ['my publisher rejected the novel', 'the landlord changed the conditions again', 'i deleted my old phone backup by accident', 'whats in a name', 'the stream behind our house is frozen', 'do you think people should be allowed to delete their history?', 'somebody put me on a list of guests once'],
    de: ['mein verlag hat den roman abgelehnt', 'der vermieter hat die bedingungen schon wieder geändert', 'ich hab aus versehen mein altes backup gelöscht', 'namen sind schall und rauch', 'der bach hinter unserem haus ist zugefroren', 'findest du, man sollte seinen verlauf löschen dürfen?', 'irgendwer hat mich mal auf eine gästeliste gesetzt'],
    other: [['it', 'il mio editore ha pubblicato un libro di ricette']] }),
];
