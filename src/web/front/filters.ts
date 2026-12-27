/**
 * The stream's filters as tags, with results while typing (CCB-S6-010, D-275).
 *
 * With scripts these replace the plain form; the form stays for a visitor without them. A
 * change asks the stream client for the newest matching posts (`window.cinderellaFilter`), so
 * the page is never reloaded, and the address follows.
 */

import { html, raw, type SafeHtml } from '../html.js';

export const FILTER_STRINGS = {
  en: {
    search: 'Search the stream', hint: 'Search the stream, results appear as you type',
    kinds: 'Kind of post', time: 'Time', all: 'All', text: 'Text', music: 'Music', image: 'Pictures',
    video: 'Video', voice: 'Voice', link: 'Links', file: 'Files', today: 'Today', week: '7 days',
    ever: 'All time', pick: 'Pick dates', from: 'From', to: 'To', apply: 'Apply',
    format: 'YYYY-MM-DD', bad: 'Write a date as YYYY-MM-DD.', clear: 'Clear',
    slideshow: 'Start slideshow', one: 'post', many: 'posts', none: 'Nothing matches these filters.',
  },
  de: {
    search: 'Im Stream suchen', hint: 'Im Stream suchen, Treffer erscheinen beim Tippen',
    kinds: 'Art des Beitrags', time: 'Zeit', all: 'Alle', text: 'Text', music: 'Musik', image: 'Bilder',
    video: 'Video', voice: 'Sprache', link: 'Links', file: 'Dateien', today: 'Heute', week: '7 Tage',
    ever: 'Immer', pick: 'Daten wählen', from: 'Von', to: 'Bis', apply: 'Anwenden',
    format: 'JJJJ-MM-TT', bad: 'Ein Datum als JJJJ-MM-TT schreiben.', clear: 'Zurücksetzen',
    slideshow: 'Diashow starten', one: 'Beitrag', many: 'Beiträge', none: 'Nichts passt zu diesen Filtern.',
  },
} as const;

export interface FilterUi {
  lang: string;
  total: number;
  search: boolean;
  byType: boolean;
  byTime: boolean;
  /** The kinds this instance allows, in the order they are offered. */
  kinds: readonly string[];
  /** Absent: the instance offers no slideshow. False: it does, but not with these filters. */
  slideshow?: boolean;
}

/** The stream's way into the slideshow (CCB-S6-027). Shown only while scripts run and there
 * are two pictures; `full-view-client.ts` presses it and keeps `data-on` true. */
function showButton(on: boolean, label: string): SafeHtml {
  return html`<button type="button" class="show-start" data-on="${on ? '1' : '0'}"><svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M8 5l11 7-11 7z"></path></svg>${label}</button>`;
}

export function filterKinds(media: Record<string, boolean>): string[] {
  return ['text', 'music', 'image', 'video', 'voice', 'link', 'file'].filter((k) =>
    k === 'music' ? media['text'] : media[k],
  );
}

export function filterUi(ui: FilterUi): SafeHtml {
  const t = FILTER_STRINGS[ui.lang === 'de' ? 'de' : 'en'];
  const start = ui.slideshow === undefined ? null : showButton(ui.slideshow, t.slideshow);
  if (!ui.search && !ui.byType && !ui.byTime) return start ? html`<div class="show-row">${start}</div>` : html``;
  const tag = (group: string, value: string, label: string): SafeHtml =>
    html`<button type="button" class="tag" data-${raw(group)}="${value}" aria-pressed="false">${label}</button>`;
  const count = `${String(ui.total)} ${ui.total === 1 ? t.one : t.many}`;
  return html`<div class="filterui" data-one="${t.one}" data-many="${t.many}" data-bad="${t.bad}">
    <div class="find-row"><div class="find">
      ${ui.search
        ? html`<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square"><circle cx="10.5" cy="10.5" r="6.5"></circle><path d="M16 16l5 5"></path></svg><input type="search" class="find-q" aria-label="${t.search}" placeholder="${t.hint}" maxlength="200" />`
        : null}
      <span class="find-count" role="status">${count}</span>
    </div>${start}</div>
    <div class="tags">
      ${ui.byType
        ? html`<div class="tag-group" role="group" aria-label="${t.kinds}">${tag('kind', '', t.all)}${ui.kinds.map((k) => tag('kind', k, t[k as 'text']))}</div>`
        : null}
      ${ui.byTime
        ? html`<div class="tag-group times" role="group" aria-label="${t.time}">${tag('time', 'today', t.today)}${tag('time', 'week', t.week)}${tag('time', 'all', t.ever)}${tag('time', 'pick', t.pick)}</div>`
        : null}
      <button type="button" class="clear" hidden>${t.clear}</button>
    </div>
    ${ui.byTime
      ? html`<form class="dates" hidden novalidate>
          <label>${t.from}<input type="text" name="from" inputmode="numeric" placeholder="${t.format}" autocomplete="off" maxlength="10" /></label>
          <label>${t.to}<input type="text" name="to" inputmode="numeric" placeholder="${t.format}" autocomplete="off" maxlength="10" /></label>
          <button type="submit" class="tag">${t.apply}</button>
          <p class="dates-hint" role="alert"></p>
        </form>`
      : null}
    <p class="nothing" ${ui.total === 0 ? null : raw('hidden')}>${t.none} <button type="button" class="clear">${t.clear}</button></p>
  </div>`;
}

export const FILTER_CSS = `.filterui{display:none}
.js .filterui{display:flex;flex-direction:column;gap:14px;padding-bottom:26px}
.js form.filters{display:none}
.filterui [hidden]{display:none!important}
.find{display:flex;align-items:center;gap:12px;min-height:54px;padding:0 16px;border:1px solid var(--border);border-radius:3px;color:var(--muted)}
.find-row{display:flex;flex-wrap:wrap;gap:10px}
.find-row .find{flex:1 1 300px;min-width:0}
.show-row{padding-bottom:26px}
/* The most visible control of its row (CCB-S6-030): filled in the text's own colour, which is
   white on a dark stream and dark on a light one. */
.show-start{display:none;align-items:center;align-self:center;gap:10px;height:46px;margin:0;padding:0 22px 0 16px;border:1px solid var(--fg);border-radius:999px;background:var(--fg);color:var(--bg);font:700 16px/1 'Source Sans 3','Segoe UI',system-ui,sans-serif;cursor:pointer;white-space:nowrap;transition:background .15s,color .15s,transform .15s}
.js .show-start[data-on="1"]{display:inline-flex}
@media (hover:hover){.show-start:hover{background:transparent;color:var(--fg)}}
.show-start:active{transform:scale(.96)}
.show-start:focus-visible{outline:none;box-shadow:0 0 0 3px color-mix(in srgb,var(--fg) 55%,transparent)}
@media (max-width:519px){.show-start{height:42px;padding:0 17px 0 12px}}
.find:focus-within{border-color:var(--accent)}
.filterui .find-q{flex:1;min-width:0;border:0;outline:0;margin:0;padding:12px 0;background:transparent;color:var(--fg);font:inherit;font-size:18px}
.find-count{margin-left:auto;font-family:'JetBrains Mono',ui-monospace,monospace;font-size:14px;white-space:nowrap}
.tags{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.tag-group{display:flex;flex-wrap:wrap;gap:8px}
.tag-group.times{margin-left:auto}
.filterui button.tag{display:inline-flex;align-items:center;gap:8px;min-height:40px;margin:0;padding:0 14px;border:1px solid var(--border);border-radius:3px;background:transparent;color:var(--fg);font:500 15px 'JetBrains Mono',ui-monospace,monospace;cursor:pointer;white-space:nowrap}
.filterui button.tag[aria-pressed=true]{border-color:var(--accent);font-weight:700;background:var(--bg-dark)}
.filterui button.tag[aria-pressed=true]::before{content:"";width:8px;height:8px;background:var(--accent)}
.filterui button.clear{min-height:40px;margin:0;padding:0 8px;border:0;background:transparent;color:var(--muted);font:inherit;font-size:15px;text-decoration:underline;cursor:pointer}
.dates{display:flex;flex-wrap:wrap;align-items:flex-end;gap:10px;padding:14px;border:1px solid var(--border);border-radius:3px}
.dates label{display:flex;flex-direction:column;gap:4px;font-size:14px;color:var(--muted)}
.dates input{min-height:40px;width:13ch;padding:0 10px;border:1px solid var(--border);border-radius:3px;background:transparent;color:var(--fg);font:500 15px 'JetBrains Mono',ui-monospace,monospace}
.dates input[aria-invalid=true]{border-color:var(--accent)}
.dates-hint{flex-basis:100%;margin:0;font-size:14px;color:var(--muted)}
.dates-hint:empty{display:none}
.nothing{margin:6px 0 0;color:var(--muted)}`;

/** Runs before the form is parsed, so it does not flash. */
export const FILTER_HEAD = `document.documentElement.classList.add('js');`;

export const FILTER_SCRIPT = `(function(){
var ui=document.querySelector('.filterui');
function giveUp(){document.documentElement.classList.remove('js');}
if(!ui)return giveUp();
if(!window.cinderellaFilter)return giveUp();
var q=ui.querySelector('.find-q'),count=ui.querySelector('.find-count'),panel=ui.querySelector('.dates'),nothing=ui.querySelector('.nothing');
var params=new URLSearchParams(location.search);
var s={q:params.get('q')||'',type:params.get('type')||'',since:params.get('since')||'',until:params.get('until')||''};
function day(back){var d=new Date(Date.now()-back*86400000);return d.toISOString().slice(0,10);}
function timeOf(){if(!s.since&&!s.until)return 'all';if(!s.until&&s.since===day(0))return 'today';if(!s.until&&s.since===day(6))return 'week';return 'pick';}
function paint(){
  Array.prototype.forEach.call(ui.querySelectorAll('[data-kind]'),function(b){b.setAttribute('aria-pressed',String(b.getAttribute('data-kind')===s.type));});
  var time=panel&&!panel.hidden?'pick':timeOf();
  Array.prototype.forEach.call(ui.querySelectorAll('[data-time]'),function(b){b.setAttribute('aria-pressed',String(b.getAttribute('data-time')===time));if(b.getAttribute('data-time')==='pick')b.setAttribute('aria-expanded',String(!!panel&&!panel.hidden));});
  ui.querySelector('.tags .clear').hidden=!(s.q||s.type||s.since||s.until);
}
function apply(){
  var p=new URLSearchParams(location.search);
  ['q','type','since','until','page','reported'].forEach(function(k){p.delete(k);});
  ['q','type','since','until'].forEach(function(k){if(s[k])p.set(k,s[k]);});
  var text=p.toString(),query=text?'?'+text:'';
  try{history.replaceState(null,'',location.pathname+query);}catch(e){}
  paint();window.cinderellaFilter(query);
}
function clear(){s={q:'',type:'',since:'',until:''};if(q)q.value='';if(panel){panel.hidden=true;panel.reset();}apply();if(q)q.focus();}
var timer=null;
if(q){q.value=s.q;q.addEventListener('input',function(){clearTimeout(timer);timer=setTimeout(function(){var v=q.value.trim();if(v===s.q)return;s.q=v;apply();},300);});}
ui.addEventListener('click',function(e){
  var b=e.target.closest&&e.target.closest('button');if(!b)return;
  if(b.classList.contains('clear'))return clear();
  if(b.hasAttribute('data-kind')){s.type=b.getAttribute('data-kind');return apply();}
  var time=b.getAttribute('data-time');if(!time)return;
  if(time==='pick'){panel.hidden=!panel.hidden;paint();if(!panel.hidden){panel.from.value=s.since;panel.to.value=s.until;panel.from.focus();}return;}
  if(panel)panel.hidden=true;
  s.until='';s.since=time==='today'?day(0):time==='week'?day(6):'';apply();
});
function read(field){
  var v=field.value.trim(),m=/^(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4})$/.exec(v);
  if(m)v=m[3]+'-'+('0'+m[2]).slice(-2)+'-'+('0'+m[1]).slice(-2);
  var ok=v===''||/^\\d{4}-\\d{2}-\\d{2}$/.test(v)&&!isNaN(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
  field.setAttribute('aria-invalid',String(!ok));return ok?v:null;
}
if(panel){
  panel.addEventListener('submit',function(e){
    e.preventDefault();var from=read(panel.from),to=read(panel.to),hint=panel.querySelector('.dates-hint');
    if(from===null||to===null){hint.textContent=ui.getAttribute('data-bad');return;}
    hint.textContent='';s.since=from;s.until=to;apply();
  });
  panel.addEventListener('keydown',function(e){if(e.key==='Escape'){panel.hidden=true;paint();ui.querySelector('[data-time=pick]').focus();}});
}
document.addEventListener('cinderella:filtered',function(e){
  var n=e.detail.total;count.textContent=n+' '+ui.getAttribute(n===1?'data-one':'data-many');nothing.hidden=n!==0;
});
var old=document.querySelector('.empty');
document.addEventListener('cinderella:filtered',function(){if(old&&old.parentNode){old.parentNode.removeChild(old);old=null;}});
if(old&&(s.q||s.type||s.since||s.until))old.hidden=true;
paint();
})();`;
