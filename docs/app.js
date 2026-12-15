/* Livret des protocoles — application.
   Les protocoles viennent de protocoles.json, généré par build.mjs à partir
   des fichiers Markdown. Aucune bibliothèque externe n'est chargée ici. */
'use strict';

const el = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

let LIVRET = null;      // contenu de protocoles.json
let DOCS = [];          // liste des protocoles
let termesActifs = [];  // termes de la dernière recherche, surlignés dans le protocole ouvert

/* ---------- Dates ---------- */
const MOIS = ['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'];
function dateFr(iso){
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if(!m) return esc(iso || '—');
  return (+m[3]) + (m[3] === '01' ? 'er' : '') + ' ' + MOIS[+m[2]-1] + ' ' + m[1];
}
function aujourdhui(){
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
}
const estPerime = d => /^\d{4}-\d{2}-\d{2}$/.test(d.revoir_avant || '') && d.revoir_avant < aujourdhui();
const estBrouillon = d => d.statut !== 'valide';

/* Copie autonome (un seul fichier HTML) : ancienne de plus de 3 mois ? */
function copieAncienne(){
  if(!LIVRET || LIVRET.mode !== 'fichier' || !LIVRET.genere_le) return false;
  const limite = new Date(LIVRET.genere_le);
  limite.setMonth(limite.getMonth() + 3);
  return new Date() > limite;
}
const URL_EN_LIGNE = 'https://oleggd-ctrl.github.io/Livret-internes/';
function bandeauCopie(){
  if(!copieAncienne()) return '';
  return '<div class="banner stale"><strong>Copie de plus de 3 mois.</strong> Ce fichier a été fabriqué le ' +
    dateFr(LIVRET.genere_le.slice(0, 10)) + ' : des protocoles ont pu changer depuis. Consultez la version à jour : ' +
    esc(URL_EN_LIGNE) + '</div>';
}

/* ---------- Recherche insensible aux accents et à la casse ----------
   plier() renvoie le texte « plié » (minuscules, sans accents, œ → oe…)
   et, pour chaque caractère plié, sa position dans le texte d'origine :
   on peut ainsi surligner le texte d'origine. */
function plier(s){
  let n = ''; const map = [];
  for(let i = 0; i < s.length; i++){
    let f = s[i].normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    if(f === 'œ') f = 'oe';
    else if(f === 'æ') f = 'ae';
    else if(f === '’' || f === '‘') f = "'";
    else if(f === ' ' || f === ' ') f = ' ';
    else if(f === 'ß') f = 'ss';
    for(let k = 0; k < f.length; k++){ n += f[k]; map.push(i); }
  }
  map.push(s.length);
  return { n, map };
}
const termesDe = q => plier(q).n.split(/\s+/).filter(Boolean);

/* Plages [début, fin[ (dans le texte d'origine) où apparaissent les termes */
function plages(texte, termes, pli){
  const p = pli || plier(texte), r = [];
  termes.forEach(t => {
    let i = p.n.indexOf(t);
    while(i >= 0){ r.push([p.map[i], p.map[i + t.length - 1] + 1]); i = p.n.indexOf(t, i + t.length); }
  });
  r.sort((a, b) => a[0] - b[0]);
  const fus = [];
  r.forEach(x => { const d = fus[fus.length-1]; if(d && x[0] <= d[1]) d[1] = Math.max(d[1], x[1]); else fus.push(x.slice()); });
  return fus;
}
function surligner(texte, termes){
  let out = '', pos = 0;
  plages(texte, termes).forEach(([a, b]) => { out += esc(texte.slice(pos, a)) + '<mark>' + esc(texte.slice(a, b)) + '</mark>'; pos = b; });
  return out + esc(texte.slice(pos));
}

function extrait(d, termes){
  let best = -1;
  termes.forEach(t => { const i = d._pli.n.indexOf(t); if(i >= 0 && (best < 0 || i < best)) best = i; });
  if(best < 0) return '';
  const o = d._pli.map[best];
  let a = Math.max(0, o - 50), b = Math.min(d.texte.length, o + 110);
  if(a > 0){ const sp = d.texte.indexOf(' ', a); if(sp > 0 && sp < o) a = sp + 1; }
  if(b < d.texte.length){ const sp = d.texte.lastIndexOf(' ', b); if(sp > o) b = sp; }
  return (a > 0 ? '… ' : '') + surligner(d.texte.slice(a, b), termes) + (b < d.texte.length ? ' …' : '');
}

function search(q){
  const termes = termesDe(q);
  if(!termes.length){ termesActifs = []; show('home'); return; }
  const hits = DOCS
    .filter(d => termes.every(t => d._pli.n.includes(t)))
    .map(d => ({ d, titre: termes.every(t => d._pliTitre.includes(t)) ? 1 : 0 }))
    .sort((x, y) => y.titre - x.titre)
    .map(x => x.d);
  termesActifs = termes;
  el('rlist').innerHTML = hits.length
    ? '<div class="updated">' + hits.length + ' résultat' + (hits.length > 1 ? 's' : '') + '</div>' + hits.map(d => card(d, extrait(d, termes))).join('')
    : '<div class="empty">Aucun résultat pour « ' + esc(q.trim()) + ' »</div>';
  show('results');
}

/* ---------- Vues ---------- */
function sousTitre(d){
  if(d.resume) return esc(d.resume);
  return 'Version ' + esc(d.version) + (d.valide_le && !estBrouillon(d) ? ' · validé le ' + dateFr(d.valide_le) : '');
}
function card(d, snip){
  const badges = (estBrouillon(d) ? '<span class="badge draft">Brouillon</span>' : '') +
                 (estPerime(d) ? '<span class="badge stale">À revoir</span>' : '');
  return '<button class="card' + (estBrouillon(d) ? ' is-draft' : '') + '" data-id="' + esc(d.id) + '">' +
         '<div class="t">' + badges + esc(d.titre) + '</div>' +
         '<div class="s">' + sousTitre(d) + '</div>' +
         (snip ? '<div class="snip">' + snip + '</div>' : '') + '</button>';
}

function renderHome(){
  const L = LIVRET, b = [];
  if(L.mode === 'apercu'){
    b.push('<div class="banner preview"><strong>Aperçu local.</strong> Cette version contient des brouillons non validés. Elle n\'est pas publiée.</div>');
  }
  if(L.mode === 'fichier'){
    b.push('<div class="banner copie"><strong>Copie autonome du livret</strong> · version ' + esc(L.version) +
           ' · fabriquée le ' + dateFr(L.genere_le.slice(0, 10)) + '</div>');
    b.push(bandeauCopie());
  }
  if(DOCS.some(d => d.demo)){
    b.push('<div class="demo"><strong>Maquette de démonstration.</strong> Les titres donnent la structure ; tous les textes sont du remplissage sans aucune valeur médicale.</div>');
  }
  el('banners').innerHTML = b.join('');

  const n = DOCS.length;
  el('updated').textContent = n + ' protocole' + (n > 1 ? 's' : '') +
    (L.date_contenu ? ' · contenu à jour au ' + dateFr(L.date_contenu).replace(/<[^>]+>/g, '') : '');

  let html = '', cat = null;
  DOCS.forEach(d => {
    if(d.categorie !== cat){ cat = d.categorie; html += '<h2 class="cat">' + esc(cat) + '</h2>'; }
    html += card(d);
  });
  el('list').innerHTML = html || '<div class="empty">Aucun protocole.</div>';

  el('footer').innerHTML =
    (DOCS.some(d => d.demo) ? 'Démonstration · contenu fictif · ' : '') +
    'Livret version ' + esc(L.version) +
    (L.genere_le ? ' · généré le ' + dateFr(L.genere_le.slice(0, 10)) : '') +
    (L.mode === 'fichier'
      ? ' — copie autonome : elle ne se met pas à jour. Version à jour : ' + esc(URL_EN_LIGNE)
      : ' — une fois installée, l\'application reste disponible sans réseau et se met à jour dès qu\'une connexion est trouvée.');
}

function show(view){
  ['home','results','doc'].forEach(v => el(v).classList.toggle('hidden', v !== view));
}

function enTete(d){
  const h = [];
  if(copieAncienne()) h.push(bandeauCopie());
  if(estBrouillon(d)){
    h.push('<div class="banner draft">Brouillon — ne pas utiliser<small>Protocole non validé, visible uniquement dans l\'aperçu local.</small></div>');
  }
  if(estPerime(d)){
    h.push('<div class="banner stale"><strong>Date de révision dépassée.</strong> Ce protocole devait être revu avant le ' + dateFr(d.revoir_avant) +
           '. Vérifiez auprès d\'un senior qu\'il est toujours d\'actualité.</div>');
  }
  if(d.demo){
    h.push('<div class="demo"><strong>Maquette de démonstration.</strong> Texte de remplissage sans aucune valeur médicale.</div>');
  }
  h.push('<h1>' + esc(d.titre) + '</h1>');
  h.push('<div class="meta">' + esc(d.categorie) + '</div>');
  const vp = Array.isArray(d.valide_par) ? d.valide_par.join(', ') : (d.valide_par || '');
  h.push('<div class="valid">' +
    '<b>Version ' + esc(d.version) + '</b>' +
    ' · validée le <b>' + dateFr(d.valide_le) + '</b>' +
    '<br>Validateurs : <b>' + esc(vp || '—') + '</b>' +
    '<br>À revoir avant le ' + dateFr(d.revoir_avant) +
    '</div>');
  return h.join('');
}

function openDoc(id){
  const d = DOCS.find(x => x.id === id);
  if(!d) return;
  const art = el('article');
  art.className = estBrouillon(d) ? 'is-draft' : '';
  art.innerHTML = enTete(d) + d.html +
    (estBrouillon(d) ? '<div class="banner draft">Brouillon — ne pas utiliser</div>' : '');
  show('doc');
  const premier = termesActifs.length ? marquer(art, termesActifs) : null;
  if(premier) premier.scrollIntoView({ block: 'center' });
  else window.scrollTo(0, 0);
}

/* Surligne les termes recherchés dans le protocole ouvert ; renvoie la 1re occurrence */
function marquer(racine, termes){
  const w = document.createTreeWalker(racine, NodeFilter.SHOW_TEXT, {
    acceptNode: n => n.parentNode.closest('h1,.meta,.valid,.banner,.demo') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
  });
  const noeuds = []; let n;
  while((n = w.nextNode())) noeuds.push(n);
  let premier = null;
  noeuds.forEach(t => {
    const p = plages(t.nodeValue, termes);
    if(!p.length) return;
    const frag = document.createDocumentFragment(); let pos = 0;
    p.forEach(([a, b]) => {
      frag.appendChild(document.createTextNode(t.nodeValue.slice(pos, a)));
      const m = document.createElement('mark'); m.className = 'hit'; m.textContent = t.nodeValue.slice(a, b);
      frag.appendChild(m); if(!premier) premier = m; pos = b;
    });
    frag.appendChild(document.createTextNode(t.nodeValue.slice(pos)));
    t.parentNode.replaceChild(frag, t);
  });
  return premier;
}

/* ---------- Navigation ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('.card');
  if(b){
    if(el('results').classList.contains('hidden')) termesActifs = [];
    location.hash = b.dataset.id;
  }
});
el('back').addEventListener('click', () => { history.length > 1 ? history.back() : (location.hash = ''); });
el('q').addEventListener('input', e => {
  if(location.hash){ history.replaceState(null, '', location.pathname + location.search); }
  search(e.target.value);
});

function route(){
  const h = decodeURIComponent(location.hash.replace(/^#/, ''));
  if(h && DOCS.some(d => d.id === h)){ openDoc(h); }
  else { el('q').value ? search(el('q').value) : show('home'); }
}
window.addEventListener('hashchange', route);

function net(){
  const n = el('net');
  if(navigator.onLine){ n.textContent = 'à jour'; n.classList.remove('off'); }
  else { n.textContent = 'hors ligne'; n.classList.add('off'); }
}
window.addEventListener('online', net);
window.addEventListener('offline', net);

/* ---------- Service worker (version publiée uniquement) ---------- */
function serviceWorker(){
  if(!('serviceWorker' in navigator)) return;
  if(LIVRET.mode !== 'publication'){
    // Aperçu local ou fichier autonome : pas de cache hors ligne, on retire un éventuel ancien service worker.
    navigator.serviceWorker.getRegistrations().then(rs => rs.forEach(r => r.unregister())).catch(() => {});
    return;
  }
  const avait = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if(!avait || document.querySelector('.toast')) return;
    const t = document.createElement('button');
    t.className = 'toast';
    t.textContent = 'Nouvelle version du livret installée — toucher pour l\'afficher';
    t.onclick = () => location.reload();
    document.body.appendChild(t);
  });
}

/* ---------- Démarrage ---------- */
function demarrer(livret){
  LIVRET = livret;
  DOCS = livret.protocoles;
  DOCS.forEach(d => {
    d._pli = plier(d.texte);
    d._pliTitre = plier(d.titre + ' ' + (d.mots_cles || []).join(' ')).n;
  });
  if(livret.mode === 'apercu') document.title = '[APERÇU] ' + document.title;
  renderHome(); route(); net(); serviceWorker();
}

if(window.LIVRET_INTEGRE){
  demarrer(window.LIVRET_INTEGRE);
} else {
  fetch('protocoles.json')
    .then(r => { if(!r.ok) throw new Error(r.status); return r.json(); })
    .then(demarrer)
    .catch(() => {
      el('updated').textContent = 'Impossible de charger le livret. Vérifiez la connexion puis rechargez la page.';
    });
}
