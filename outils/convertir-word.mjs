#!/usr/bin/env node
/* Conversion d'un document Word (.docx) en brouillon Markdown.
 *
 *   npm run convertir -- "/chemin/vers/Protocole.docx" [identifiant]
 *
 * Produit brouillons/<identifiant>.md (statut: brouillon) et les images dans
 * brouillons/images/. Nécessite pandoc (https://pandoc.org) installé sur la machine.
 *
 * Ce que fait l'outil, en plus de pandoc :
 *  - les images EMF de Word qui ne contiennent qu'une image bitmap sont converties en PNG ;
 *    les EMF réellement vectoriels sont signalés (à exporter à la main depuis Word) ;
 *  - les images que pandoc oublie (images flottantes, zones de texte) sont ajoutées
 *    à la fin du fichier, dans une section à replacer à la main ;
 *  - les titres en gras souligné seuls sur leur ligne deviennent des titres (## …) ;
 *  - nettoyage de quelques artefacts de pandoc (gras vides, séparateurs de listes).
 * Le texte lui-même n'est jamais modifié.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BROUILLONS = path.join(RACINE, 'brouillons');
const IMAGES = path.join(BROUILLONS, 'images');
const AC = 'À_COMPLÉTER';

const args = process.argv.slice(2).filter(a => a !== '--remplacer');
const remplacer = process.argv.includes('--remplacer');
const docx = args[0];
if (!docx || !fs.existsSync(docx)) {
  console.error('Usage : npm run convertir -- "/chemin/vers/fichier.docx" [identifiant] [--remplacer]');
  process.exit(1);
}
const base = path.basename(docx, path.extname(docx));
const id = args[1] || slug(base);
const sortieMd = path.join(BROUILLONS, id + '.md');
if (fs.existsSync(sortieMd) && !remplacer) {
  console.error(`✗ ${path.relative(RACINE, sortieMd)} existe déjà. Ajoutez --remplacer pour l'écraser.`);
  process.exit(1);
}
try { execFileSync('pandoc', ['--version'], { stdio: 'ignore' }); }
catch { console.error('✗ pandoc est introuvable. Installez-le depuis https://pandoc.org/installing.html'); process.exit(1); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conv-word-'));
const rapport = [];

// 1. Pandoc
const brut = execFileSync('pandoc', [docx, '-f', 'docx', '-t', 'gfm', '--wrap=none', `--extract-media=${tmp}`], { encoding: 'utf8', maxBuffer: 64e6 });

// 2. Toutes les images présentes dans le .docx (pandoc en oublie certaines)
execFileSync('unzip', ['-o', '-q', docx, 'word/media/*', 'word/document.xml', 'word/_rels/document.xml.rels', '-d', path.join(tmp, 'zip')], { stdio: 'ignore' });
const recadrages = lireRecadrages(path.join(tmp, 'zip', 'word'));   // image → recadrage/rotation appliqués dans Word
const dossierMedia = path.join(tmp, 'zip', 'word', 'media');
const medias = fs.existsSync(dossierMedia)
  ? fs.readdirSync(dossierMedia).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  : [];

fs.mkdirSync(IMAGES, { recursive: true });
const correspondance = new Map();   // image1.emf → { fichier: 'id-1.png' | null, note }
for (const m of medias) {
  const n = (m.match(/(\d+)/) || [, String(correspondance.size + 1)])[1];
  const ext = path.extname(m).toLowerCase();
  const src = path.join(dossierMedia, m);
  if (ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.gif') {
    const nom = `${id}-${n}${ext === '.jpeg' ? '.jpg' : ext}`;
    fs.copyFileSync(src, path.join(IMAGES, nom));
    correspondance.set(m, { fichier: nom });
  } else if (ext === '.emf') {
    const rc = recadrages.get(m) || {};
    const r = emfVersPng(fs.readFileSync(src), rc.recadrage);
    if (r) {
      const nom = `${id}-${n}.png`;
      fs.writeFileSync(path.join(IMAGES, nom), r.png);
      correspondance.set(m, { fichier: nom, note: `EMF converti en PNG (${r.largeur}×${r.hauteur} px)` +
        (r.recadree ? ', recadrée comme dans Word' : '') });
    } else {
      correspondance.set(m, { fichier: null, note: 'EMF vectoriel : conversion automatique impossible' });
    }
  } else {
    correspondance.set(m, { fichier: null, note: `format ${ext} non pris en charge` });
  }
  const rc = recadrages.get(m) || {};
  const c = correspondance.get(m);
  if (rc.recadrage && !c.note?.includes('recadrée') && c.fichier) c.note = (c.note ? c.note + ', ' : '') + 'ATTENTION : recadrée dans Word, recadrage non appliqué';
  if (rc.rotation) c.note = (c.note ? c.note + ', ' : '') + `tournée de ${rc.rotation}° dans Word (rotation non appliquée)`;
}

// 3. Nettoyage du Markdown
const utilisees = new Set();
let texte = brut.replace(/\r\n?/g, '\n');

// Images : chacune sur sa propre ligne, en gardant le préfixe de citation (« > ») éventuel
texte = texte.split('\n').map(ligne => {
  if (!/<img\b/.test(ligne)) return ligne;
  const prefixe = (/^((?:[ \t]*>)*[ \t]*)/.exec(ligne) || ['', ''])[1];
  const vide = prefixe.replace(/[ \t]+$/, '');
  const morceaux = ligne.slice(prefixe.length).split(/(<img\b[^>]*\/?>)/);
  const out = [];
  for (const mc of morceaux) {
    const src = (/^<img\b[^>]*src="([^"]+)"/.exec(mc) || [])[1];
    if (src) {
      const m = path.basename(src);
      utilisees.add(m);
      out.push(vide, prefixe + imageMd(m), vide);
    } else if (mc.trim()) out.push(prefixe + mc.trim());
  }
  return out.join('\n');
}).join('\n');
texte = texte
  .replace(/^[ \t]*<!-- -->[ \t]*$/gm, '')                    // séparateurs de listes de pandoc
  .replace(/\*\*<u>\s*<\/u>\*\*/g, '')                        // soulignés vides
  .replace(/(^|[ \t])\*\*[ \t]{2,}\n[ \t]*(?=\S)/gm, '$1**')   // gras ouvert puis saut de ligne forcé
  .replace(/^[ \t\u00a0]*\*[ \t\u00a0]+\*[ \t\u00a0]*$/gm, '')    // italique vide seul sur sa ligne
  .split('\n').map(nettoyerGras).join('\n')
  .replace(/^([ \t]*)- *$/gm, '');                             // puces vides

// Titres : ligne entière en gras souligné → ## Titre
texte = texte.replace(/^\*\*<u>([^\n]+?)<\/u>\*\*([^\n*]{0,40})$/gm, (_, t, reste) => `## ${t.replace(/ {2}$/, '').trim()}${reste.trimEnd()}`);
texte = texte.replace(/^\*\*<u>([^\n]+?)  \n([^\n]+?)<\/u>\*\*$/gm, (_, a, b) => `## ${a.trim()} ${b.trim()}`);

// Le premier titre identique au nom du fichier est le titre du protocole
const titreDoc = premiereMajuscule(base);
texte = texte.replace(/^\s*## ([^\n]+)\n/, (tout, t) => (sansAccents(t).toLowerCase() === sansAccents(base).toLowerCase() ? '' : tout));
texte = texte.replace(/\n{3,}/g, '\n\n').trim() + '\n';

// Images non placées par pandoc
const oubliees = [...correspondance.keys()].filter(m => !utilisees.has(m));
if (oubliees.length) {
  texte += `\n## ${AC} : images non placées par la conversion\n\n` +
    `<!-- Ces images sont dans le document Word mais pandoc ne les a pas placées dans le texte ` +
    `(images flottantes ou dans des zones de texte). Déplacez chacune à sa place, puis supprimez cette section. -->\n\n` +
    oubliees.map(m => imageMd(m)).join('\n\n') + '\n';
}

// Mots-clés : les titres de section du document
const sections = [...texte.matchAll(/^## (.+)$/gm)].map(x => x[1].replace(/<[^>]+>/g, '').trim()).filter(t => !t.startsWith(AC));

const entete = [
  '---',
  `id: ${id}`,
  `titre: ${titreDoc}`,
  `categorie: ${titreDoc}   # ${AC} : catégorie proposée d'après le nom du fichier Word`,
  `version: "${AC}"`,
  'statut: brouillon        # ou : valide',
  `valide_le: ${AC}`,
  `valide_par: [${AC}]`,
  `revoir_avant: ${AC}`,
  `mots_cles: [${sections.map(yamlItem).join(', ')}]`,
  `# source: ${path.basename(docx)} (converti le ${new Date().toISOString().slice(0, 10)})`,
  '---',
  '',
].join('\n');

fs.writeFileSync(sortieMd, entete + '\n' + texte);
fs.rmSync(tmp, { recursive: true, force: true });

console.log(`✓ ${path.relative(RACINE, sortieMd)} écrit.`);
for (const [m, c] of correspondance) {
  console.log(`   ${m.padEnd(12)} → ${c.fichier ? 'brouillons/images/' + c.fichier : '(aucun fichier)'}${c.note ? '  — ' + c.note : ''}${utilisees.has(m) ? '' : '  — NON PLACÉE PAR PANDOC'}`);
}

/* ------------------------------------------------------------------ */

/* Dans une ligne, les « ** » vont par paires : on retire les espaces collés à
   l'intérieur des marqueurs (sinon le gras ne s'affiche pas) et les gras vides. */
function nettoyerGras(ligne) {
  const p = ligne.split('**');
  if (p.length < 3 || p.length % 2 === 0) return ligne;
  let out = p[0];
  for (let i = 1; i < p.length; i += 2) {
    const dedans = p[i], apres = p[i + 1];
    const t = dedans.replace(/^[\s\u00a0]+|[\s\u00a0]+$/g, '');
    if (!t || /^<u>[\s\u00a0]*<\/u>$/.test(t)) { out += (dedans ? ' ' : '') + apres; continue; }
    const avant = /^[\s\u00a0]/.test(dedans) && !/\s$/.test(out) ? ' ' : '';
    const fin = /[\s\u00a0]$/.test(dedans) && !/^\s/.test(apres) ? ' ' : '';
    out += avant + '**' + t + '**' + fin + apres;
  }
  return out.replace(/[ \t\u00a0]+$/, ln => ln.endsWith('  ') ? '  ' : '');
}

function imageMd(media) {
  const c = correspondance.get(media);
  if (!c) return `<!-- ${AC} : image ${media} introuvable -->`;
  if (!c.fichier) return `> **${AC} — image manquante (${media})** : ${c.note}. Exportez-la depuis Word en PNG, placez-la dans brouillons/images/ et remplacez ce paragraphe par l'image.`;
  return `![](images/${c.fichier})`;
}

function slug(s) {
  return sansAccents(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'protocole';
}
function sansAccents(s) { return s.normalize('NFD').replace(/[̀-ͯ]/g, ''); }
function premiereMajuscule(s) { const t = s.replace(/[_-]+/g, ' ').trim().toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); }
function yamlItem(s) { return /^[\p{L}\p{N} '’()-]+$/u.test(s) && !/^\d/.test(s) ? s : JSON.stringify(s); }

/* Recadrage (a:srcRect) et rotation de chaque image, lus dans document.xml */
function lireRecadrages(dossierWord) {
  const res = new Map();
  try {
    const rels = fs.readFileSync(path.join(dossierWord, '_rels', 'document.xml.rels'), 'utf8');
    const cible = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map(x => [
      (/Id="([^"]+)"/.exec(x[0]) || [])[1], path.basename((/Target="([^"]+)"/.exec(x[0]) || [])[1] || '')]));
    const doc = fs.readFileSync(path.join(dossierWord, 'document.xml'), 'utf8');
    for (const d of doc.matchAll(/<w:drawing>[\s\S]*?<\/w:drawing>/g)) {
      const rid = (/r:embed="([^"]+)"/.exec(d[0]) || [])[1];
      if (!rid || !cible.get(rid)) continue;
      const sr = /<a:srcRect\b([^>]*)\/>/.exec(d[0]);
      const v = k => sr ? Number((new RegExp(`\\b${k}="(-?\\d+)"`).exec(sr[1]) || [, 0])[1]) / 100000 : 0;
      const recadrage = { l: v('l'), t: v('t'), r: v('r'), b: v('b') };
      const rot = Number((/<a:xfrm\b[^>]*\brot="(\d+)"/.exec(d[0]) || [, 0])[1]) / 60000;
      res.set(cible.get(rid), {
        recadrage: Object.values(recadrage).some(x => x > 0) ? recadrage : null,
        rotation: rot ? Math.round(rot) : 0,
      });
    }
  } catch { /* pas bloquant */ }
  return res;
}

/* EMF → PNG, uniquement si l'EMF ne contient qu'une image bitmap (cas fréquent
   des images collées dans Word). Renvoie null pour un dessin vectoriel. */
function emfVersPng(b, recadrage) {
  let off = 0, dib = null, dessin = 0;
  while (off + 8 <= b.length) {
    const type = b.readUInt32LE(off), taille = b.readUInt32LE(off + 4);
    if (taille < 8) break;
    if (type === 81 /* EMR_STRETCHDIBITS */) {
      if (dib) return null;   // plusieurs bitmaps : composition, on ne tente pas
      dib = off;
    } else if (type !== 1 && type !== 14) dessin++;   // autre chose qu'en-tête / fin
    off += taille;
  }
  if (!dib || dessin) return null;
  const offBmi = b.readUInt32LE(dib + 48), offBits = b.readUInt32LE(dib + 56);
  const h = dib + offBmi;
  const largeur = b.readInt32LE(h + 4), hauteurBrute = b.readInt32LE(h + 8);
  const bpp = b.readUInt16LE(h + 14), compression = b.readUInt32LE(h + 16);
  if ((bpp !== 32 && bpp !== 24) || compression !== 0) return null;
  const H = Math.abs(hauteurBrute), basEnHaut = hauteurBrute > 0;
  const pas = Math.ceil(largeur * bpp / 32) * 4, octets = bpp / 8;
  // Recadrage tel qu'appliqué dans Word (fractions de chaque bord)
  const rc = recadrage || { l: 0, t: 0, r: 0, b: 0 };
  const x0 = Math.round(largeur * rc.l), x1 = largeur - Math.round(largeur * rc.r);
  const y0 = Math.round(H * rc.t), y1 = H - Math.round(H * rc.b);
  if (x1 - x0 < 1 || y1 - y0 < 1) return null;
  const L = x1 - x0, hauteur = y1 - y0;
  const lignes = Buffer.alloc((L * 3 + 1) * hauteur);
  for (let y = 0; y < hauteur; y++) {
    const yy = y + y0, srcY = basEnHaut ? H - 1 - yy : yy;
    const s = dib + offBits + srcY * pas, d = y * (L * 3 + 1);
    lignes[d] = 0;
    for (let x = 0; x < L; x++) {
      const p = s + (x + x0) * octets;
      lignes[d + 1 + x * 3] = b[p + 2];
      lignes[d + 2 + x * 3] = b[p + 1];
      lignes[d + 3 + x * 3] = b[p];
    }
  }
  const morceau = (t, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(t, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(L, 0); ihdr.writeUInt32BE(hauteur, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    morceau('IHDR', ihdr),
    morceau('IDAT', zlib.deflateSync(lignes, { level: 9 })),
    morceau('IEND', Buffer.alloc(0)),
  ]);
  return { png, largeur: L, hauteur, recadree: L !== largeur || hauteur !== H };
}
