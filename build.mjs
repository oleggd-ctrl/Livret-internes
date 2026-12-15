#!/usr/bin/env node
/* Construction du livret.
 *
 *   node build.mjs publication   → docs/      (contenu/ uniquement, contrôles stricts)
 *   node build.mjs apercu        → .preview/  (contenu/ + brouillons/, bandeau BROUILLON)
 *   node build.mjs fichier       → fichier-autonome/livret-protocoles.html (un seul fichier, contenu/ uniquement)
 *   node build.mjs servir <dossier> [port]   → petit serveur local pour tester
 *
 * Les commandes npm correspondantes sont décrites dans README.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';
import MarkdownIt from 'markdown-it';

const RACINE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(RACINE, 'src');
const CONTENU = path.join(RACINE, 'contenu');
const BROUILLONS = path.join(RACINE, 'brouillons');
const BASE_URL = '/Livret-internes/';   // chemin sous lequel GitHub Pages sert le site

const CHAMPS_OBLIGATOIRES = ['id', 'titre', 'categorie', 'version', 'statut', 'valide_le', 'valide_par', 'revoir_avant', 'mots_cles'];
const A_COMPLETER = /[ÀA]_COMPL[ÉE]TER/i;
const FICHIERS_APP = ['index.html', 'app.css', 'app.js', 'manifest.json', 'icon-192.png', 'icon-512.png', 'icon-maskable.png'];

const md = new MarkdownIt({ html: true, linkify: false, typographer: false });

/* ------------------------------------------------------------------ */
/* Lecture et contrôle d'un protocole                                  */
/* ------------------------------------------------------------------ */

function lireProtocole(fichier, origine) {
  const nom = path.relative(RACINE, fichier);
  const erreurs = [];      // bloquantes pour la publication
  const avertissements = [];
  const brut = fs.readFileSync(fichier, 'utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n');

  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(brut);
  if (!m) {
    return { nom, erreurs: [`l'en-tête manque : le fichier doit commencer par une ligne « --- », puis les champs, puis une ligne « --- ».`], avertissements, meta: {} };
  }
  let meta;
  try {
    meta = yaml.load(m[1], { schema: yaml.CORE_SCHEMA }) || {};
  } catch (e) {
    return { nom, erreurs: [`l'en-tête est mal écrit (${e.reason || e.message}, ligne ${(e.mark?.line ?? 0) + 2}).`], avertissements, meta: {} };
  }
  const corps = m[2];

  for (const c of CHAMPS_OBLIGATOIRES) {
    const v = meta[c];
    if (v === undefined || v === null || v === '') erreurs.push(`le champ « ${c} » est manquant ou vide.`);
  }
  if (meta.valide_par !== undefined && !(Array.isArray(meta.valide_par) && meta.valide_par.filter(Boolean).length)) {
    erreurs.push(`« valide_par » doit être une liste d'au moins un nom, par exemple : valide_par: [Dr Martin, Dr Durand]`);
  }
  if (meta.mots_cles !== undefined && meta.mots_cles !== null && !Array.isArray(meta.mots_cles)) {
    erreurs.push(`« mots_cles » doit être une liste, par exemple : mots_cles: [sepsis, noradrénaline]`);
  }
  if (typeof meta.version === 'number') {
    erreurs.push(`« version » doit être écrite entre guillemets, par exemple : version: "1.0" (sinon 1.0 devient 1).`);
  }
  for (const c of ['valide_le', 'revoir_avant']) {
    const v = meta[c];
    if (v && !A_COMPLETER.test(String(v)) && !dateValide(String(v))) erreurs.push(`« ${c} » doit être une date au format AAAA-MM-JJ (reçu : ${v}).`);
  }
  if (dateValide(meta.valide_le) && dateValide(meta.revoir_avant) && meta.revoir_avant <= meta.valide_le) {
    erreurs.push(`« revoir_avant » (${meta.revoir_avant}) doit être postérieure à « valide_le » (${meta.valide_le}).`);
  }
  if (meta.id && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(String(meta.id))) {
    erreurs.push(`« id » ne doit contenir que des minuscules sans accent, des chiffres et des tirets (reçu : ${meta.id}).`);
  }
  const attendu = path.basename(fichier, '.md');
  if (meta.id && meta.id !== attendu) {
    erreurs.push(`« id » (${meta.id}) doit être identique au nom du fichier (${attendu}.md).`);
  }
  if (meta.statut !== 'valide' && meta.statut !== 'brouillon') {
    erreurs.push(`« statut » doit valoir « valide » ou « brouillon » (reçu : ${meta.statut}).`);
  }
  if (origine === 'contenu' && meta.statut !== 'valide') {
    erreurs.push(`ce fichier est dans contenu/ mais son statut n'est pas « valide ». Un protocole non validé doit rester dans brouillons/.`);
  }
  if (A_COMPLETER.test(brut)) {
    const lignes = brut.split('\n').map((l, i) => A_COMPLETER.test(l) ? i + 1 : 0).filter(Boolean);
    erreurs.push(`il reste des « À_COMPLÉTER » (ligne${lignes.length > 1 ? 's' : ''} ${lignes.join(', ')}).`);
  }

  // Rendu HTML
  let html = md.render(corps);
  const images = [];
  html = html.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = (/\bsrc\s*=\s*"([^"]*)"/i.exec(tag) || /\bsrc\s*=\s*'([^']*)'/i.exec(tag) || [])[1];
    if (!src) { erreurs.push(`image sans chemin : ${tag}`); return tag; }
    if (/^(https?:)?\/\//i.test(src)) { erreurs.push(`image externe interdite (${src}) : copiez-la dans ${origine}/images/.`); return tag; }
    const rel = src.replace(/^\.\//, '');
    if (!/^images\/[^/]+$/.test(rel)) { erreurs.push(`image « ${src} » : le chemin doit être de la forme images/nom-du-fichier.png`); return tag; }
    const disque = path.join(origine === 'contenu' ? CONTENU : BROUILLONS, rel);
    const existe = fs.existsSync(disque);
    if (!existe) erreurs.push(`image introuvable : ${path.relative(RACINE, disque)}`);
    images.push({ rel, disque });
    const alt = (/\balt\s*=\s*"([^"]*)"/i.exec(tag) || [])[1] || '';
    // Dimensions écrites dans la page : la mise en page ne bouge pas pendant le chargement
    const dim = existe ? dimensionsImage(disque) : null;
    const taille = dim ? ` width="${dim[0]}" height="${dim[1]}"` : '';
    return `<a class="img" href="${rel}" target="_blank" rel="noopener"><img src="${rel}" alt="${alt}"${taille} loading="lazy"></a>`;
  });
  // Tableaux : enveloppe pour le défilement horizontal ; on retire les largeurs imposées par Word
  html = html
    .replace(/<colgroup>[\s\S]*?<\/colgroup>/gi, '')
    .replace(/<table\b[^>]*>/gi, '<div class="tw"><table>')
    .replace(/<\/table>/gi, '</table></div>')
    .replace(/<!--[\s\S]*?-->/g, '');

  const texte = [meta.titre, meta.categorie, ...(Array.isArray(meta.mots_cles) ? meta.mots_cles : []), texteBrut(html)]
    .filter(Boolean).join(' · ');

  return {
    nom, erreurs, avertissements, images,
    meta,
    protocole: {
      id: String(meta.id ?? attendu),
      titre: String(meta.titre ?? attendu),
      categorie: String(meta.categorie ?? 'Sans catégorie'),
      resume: meta.resume ? String(meta.resume) : undefined,
      version: meta.version != null ? String(meta.version) : '',
      statut: meta.statut,
      valide_le: meta.valide_le != null ? String(meta.valide_le) : '',
      valide_par: Array.isArray(meta.valide_par) ? meta.valide_par.map(String) : (meta.valide_par ? [String(meta.valide_par)] : []),
      revoir_avant: meta.revoir_avant != null ? String(meta.revoir_avant) : '',
      mots_cles: Array.isArray(meta.mots_cles) ? meta.mots_cles.map(String) : [],
      demo: meta.demo === true || undefined,
      html,
      texte,
    },
  };
}

function dateValide(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
}

function dimensionsImage(f) {
  const b = fs.readFileSync(f);
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return [b.readUInt32BE(16), b.readUInt32BE(20)];   // PNG
  if (b[0] === 0xff && b[1] === 0xd8) {                                                                     // JPEG
    let o = 2;
    while (o + 9 < b.length) {
      if (b[o] !== 0xff) break;
      const m = b[o + 1], l = b.readUInt16BE(o + 2);
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [b.readUInt16BE(o + 7), b.readUInt16BE(o + 5)];
      o += 2 + l;
    }
  }
  return null;
}

function texteBrut(html) {
  return html
    .replace(/<(br|\/p|\/li|\/tr|\/h\d|\/td|\/th|\/blockquote)\b[^>]*>/gi, ' ')
    .replace(/<img\b[^>]*alt="([^"]*)"[^>]*>/gi, ' $1 ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim();
}

function listerMarkdown(dossier) {
  if (!fs.existsSync(dossier)) return [];
  return fs.readdirSync(dossier).filter(f => f.endsWith('.md') && !f.startsWith('_') && f.toLowerCase() !== 'lisezmoi.md').sort().map(f => path.join(dossier, f));
}

/* ------------------------------------------------------------------ */
/* Construction                                                        */
/* ------------------------------------------------------------------ */

function construire(mode) {
  const publication = mode === 'publication';
  const fichierUnique = mode === 'fichier';
  const avecBrouillons = mode === 'apercu';
  const sortie = path.join(RACINE, publication ? 'docs' : fichierUnique ? 'fichier-autonome' : '.preview');

  const sources = [
    ...listerMarkdown(CONTENU).map(f => [f, 'contenu']),
    ...(avecBrouillons ? listerMarkdown(BROUILLONS).map(f => [f, 'brouillons']) : []),
  ];
  const lus = sources.map(([f, o]) => ({ ...lireProtocole(f, o), origine: o }));

  // Contrôles globaux
  const ids = new Map();
  for (const l of lus) {
    const id = l.protocole?.id;
    if (!id) continue;
    if (ids.has(id)) l.erreurs.push(`l'identifiant « ${id} » est déjà utilisé par ${ids.get(id)}.`);
    else ids.set(id, l.nom);
  }
  const nomsImages = new Map();
  for (const l of lus) for (const im of l.images || []) {
    const deja = nomsImages.get(im.rel);
    if (deja && deja !== im.disque) l.erreurs.push(`deux images différentes portent le même nom « ${im.rel} » (dans contenu/ et brouillons/) : renommez l'une d'elles.`);
    nomsImages.set(im.rel, im.disque);
  }

  // Bilan
  let bloquant = false;
  for (const l of lus) {
    const strict = l.origine === 'contenu';
    if (l.erreurs.length) {
      if (strict) bloquant = true;
      const titre = strict ? `✗ ${l.nom}` : `⚠ ${l.nom} (brouillon, signalé pour information)`;
      console.error(`\n${titre}`);
      l.erreurs.forEach(e => console.error(`   - ${e}`));
    }
  }
  if (!avecBrouillons && !lus.length) {
    console.error('\n✗ Aucun protocole dans contenu/ : rien à publier.');
    bloquant = true;
  }
  if (bloquant) {
    console.error(`\nLa construction est ANNULÉE : corrigez les points ci-dessus (fichiers de contenu/), puis relancez.\nRien n'a été modifié dans ${path.relative(RACINE, sortie)}/.\n`);
    process.exit(1);
  }

  if (!avecBrouillons && lus.some(l => l.protocole.statut !== 'valide')) {
    console.error('✗ Erreur interne : un brouillon serait inclus. Construction annulée.'); process.exit(1);
  }

  // Écriture
  fs.rmSync(sortie, { recursive: true, force: true });
  if (fichierUnique) return construireFichierUnique(sortie, lus);
  fs.mkdirSync(path.join(sortie, 'images'), { recursive: true });
  for (const f of FICHIERS_APP) fs.copyFileSync(path.join(SRC, f), path.join(sortie, f));
  const imagesCopiees = new Set();
  for (const l of lus) for (const im of l.images) {
    if (imagesCopiees.has(im.rel)) continue;
    fs.copyFileSync(im.disque, path.join(sortie, im.rel));
    imagesCopiees.add(im.rel);
  }
  for (const [dossier] of [[CONTENU]]) {
    const dimg = path.join(dossier, 'images');
    if (fs.existsSync(dimg)) for (const f of fs.readdirSync(dimg)) {
      if (!f.startsWith('.') && !imagesCopiees.has('images/' + f)) console.warn(`(info) image non utilisée, non publiée : contenu/images/${f}`);
    }
  }

  const protocoles = trierProtocoles(lus);

  const livret = assemblerLivret(mode, protocoles, imagesCopiees, rel => path.join(sortie, rel));

  fs.writeFileSync(path.join(sortie, 'protocoles.json'), JSON.stringify(livret, null, 1) + '\n');

  const fichiers = ['./', ...FICHIERS_APP, 'protocoles.json', ...[...imagesCopiees].sort()]
    .map(f => f === './' ? f : './' + f);
  const sw = fs.readFileSync(path.join(SRC, 'sw.modele.js'), 'utf8')
    .replace('__VERSION__', 'protocoles-' + livret.version)
    .replace('__FICHIERS__', JSON.stringify(fichiers, null, 2));
  fs.writeFileSync(path.join(sortie, 'sw.js'), sw);
  if (publication) fs.writeFileSync(path.join(sortie, '.nojekyll'), '');

  const nbB = protocoles.filter(p => p.statut !== 'valide').length;
  console.log(`\n✓ ${path.relative(RACINE, sortie)}/ construit : ${protocoles.length} protocole(s)` +
    (nbB ? ` dont ${nbB} BROUILLON(S)` : '') + `, ${imagesCopiees.size} image(s), version ${livret.version}.`);
  if (publication) {
    const fuite = protocoles.filter(p => p.statut !== 'valide');
    if (fuite.length) { console.error('✗ Erreur interne : un brouillon a été inclus.'); process.exit(1); }
  }
  return { sortie, livret };
}

function trierProtocoles(lus) {
  return lus.map(l => l.protocole).sort((a, b) =>
    a.categorie.localeCompare(b.categorie, 'fr', { sensitivity: 'base' }) ||
    a.titre.localeCompare(b.titre, 'fr', { sensitivity: 'base' }));
}

/* Données du livret + version = empreinte du contenu et du code de l'application.
   La version ne dépend pas du mode : le fichier autonome porte la même version
   que le site publié construit à partir du même contenu. */
function assemblerLivret(mode, protocoles, images, cheminImage) {
  const dates = protocoles.map(p => p.valide_le).filter(dateValide).sort();
  const livret = {
    mode,
    version: '',
    date_contenu: dates[dates.length - 1] || '',
    // Pas de date de génération en publication : un build sans changement
    // de contenu produit exactement les mêmes fichiers.
    genere_le: mode === 'publication' ? undefined : new Date().toISOString(),
    protocoles,
  };
  const h = crypto.createHash('sha256');
  h.update(JSON.stringify({ date_contenu: livret.date_contenu, protocoles }));
  for (const f of [...FICHIERS_APP, 'sw.modele.js']) h.update(fs.readFileSync(path.join(SRC, f)));
  for (const rel of [...images].sort()) h.update(rel).update(fs.readFileSync(cheminImage(rel)));
  livret.version = h.digest('hex').slice(0, 10);
  return livret;
}

/* Un seul fichier HTML : CSS, script, données et images intégrés, sans service worker */
function construireFichierUnique(sortie, lus) {
  const images = new Map();
  for (const l of lus) for (const im of l.images) images.set(im.rel, im.disque);
  const protocoles = trierProtocoles(lus);
  const livret = assemblerLivret('fichier', protocoles, images.keys(), rel => images.get(rel));

  const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp' };
  const dataUri = f => `data:${MIME[path.extname(f).toLowerCase()] || 'application/octet-stream'};base64,${fs.readFileSync(f).toString('base64')}`;
  const uris = new Map([...images].map(([rel, f]) => [rel, dataUri(f)]));
  for (const p of protocoles) {
    p.html = p.html
      // les navigateurs refusent d'ouvrir une image « data: » dans un nouvel onglet : pas de lien
      .replace(/<a class="img" href="[^"]*"[^>]*>(<img\b[^>]*>)<\/a>/g, '<span class="img">$1</span>')
      .replace(/src="(images\/[^"]+)"/g, (t, rel) => uris.has(rel) ? `src="${uris.get(rel)}"` : t);
  }

  const json = JSON.stringify(livret).replace(/</g, '\\u003c');
  const css = fs.readFileSync(path.join(SRC, 'app.css'), 'utf8');
  const js = fs.readFileSync(path.join(SRC, 'app.js'), 'utf8').replace(/<\/script/gi, '<\\/script');
  const icone = dataUri(path.join(SRC, 'icon-192.png'));
  const html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8')
    .replace(/<link rel="manifest"[^>]*>\n?/, '')
    .replace(/<link rel="(apple-touch-icon|icon)" href="icon-192.png">/g, `<link rel="$1" href="${icone}">`)
    .replace('<link rel="stylesheet" href="app.css">', () => `<style>\n${css}</style>`)
    .replace('<!--DONNEES_INTEGREES-->', () => `<script>window.LIVRET_INTEGRE = ${json};</script>`)
    .replace('<script src="app.js"></script>', () => `<script>\n${js}</script>`);

  fs.mkdirSync(sortie, { recursive: true });
  const cible = path.join(sortie, 'livret-protocoles.html');
  fs.writeFileSync(cible, html);
  console.log(`\n✓ ${path.relative(RACINE, cible)} : ${protocoles.length} protocole(s), ${images.size} image(s), ` +
    `version ${livret.version}, ${(Buffer.byteLength(html) / 1024).toFixed(0)} Ko.`);
}

/* ------------------------------------------------------------------ */
/* Petit serveur local (mêmes chemins que GitHub Pages)                */
/* ------------------------------------------------------------------ */

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp' };

function servir(dossier, port) {
  const racine = path.resolve(RACINE, dossier);
  if (!fs.existsSync(path.join(racine, 'index.html'))) {
    console.error(`✗ ${dossier}/index.html introuvable : lancez d'abord la construction.`);
    process.exit(1);
  }
  const serveur = http.createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (!url.startsWith(BASE_URL)) { res.writeHead(302, { Location: BASE_URL }); return res.end(); }
    let f = path.join(racine, url.slice(BASE_URL.length));
    if (!f.startsWith(racine)) { res.writeHead(403); return res.end(); }
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end('Introuvable'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(f).pipe(res);
  });
  serveur.on('error', e => {
    if (e.code === 'EADDRINUSE') { console.error(`Le port ${port} est occupé, essai sur ${port + 1}…`); servir(dossier, port + 1); }
    else throw e;
  });
  serveur.listen(port, '127.0.0.1', () => {
    console.log(`\nServeur local : http://localhost:${port}${BASE_URL}\n(dossier ${dossier}/ — Ctrl+C pour arrêter)\n`);
  });
}

/* ------------------------------------------------------------------ */

const [cmd, arg, port] = process.argv.slice(2);
if (cmd === 'publication' || cmd === 'apercu' || cmd === 'fichier') construire(cmd);
else if (cmd === 'servir') servir(arg || '.preview', Number(port) || (arg === 'docs' ? 8081 : 8080));
else {
  console.error('Usage : node build.mjs publication | apercu | fichier | servir <dossier> [port]');
  process.exit(1);
}
