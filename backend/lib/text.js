'use strict';

// Comparing and folding text the same way with or without ICU. The server
// also runs inside the Solo Android app, on nodejs-mobile's Node, which is
// built without it (v8_enable_i18n_support: 0): there is no Intl, normalize()
// changes nothing and localeCompare ignores its options. Where ICU is there
// (the Docker server) these do exactly what they replace.

const MARKS = /[\u0300-\u036f]/g;   // combining accents, as NFD splits them off

// What NFD then dropping MARKS makes of each accented Latin letter in
// FOLD_RANGES, as pairs: the letter, then its plain form. Generated on a Node
// with ICU; tests/text.test.js checks it still matches.
const FOLD_RANGES = [[0x00c0, 0x024f], [0x1e00, 0x1eff]];
const FOLDS = [
  "ÀAÁAÂAÃAÄAÅAÇCÈEÉEÊEËEÌIÍIÎIÏIÑNÒOÓOÔOÕOÖOÙUÚUÛUÜUÝYàaáaâaãa",
  "äaåaçcèeéeêeëeìiíiîiïiñnòoóoôoõoöoùuúuûuüuýyÿyĀAāaĂAăaĄAąaĆC",
  "ćcĈCĉcĊCċcČCčcĎDďdĒEēeĔEĕeĖEėeĘEęeĚEěeĜGĝgĞGğgĠGġgĢGģgĤHĥhĨI",
  "ĩiĪIīiĬIĭiĮIįiİIĴJĵjĶKķkĹLĺlĻLļlĽLľlŃNńnŅNņnŇNňnŌOōoŎOŏoŐOőo",
  "ŔRŕrŖRŗrŘRřrŚSśsŜSŝsŞSşsŠSšsŢTţtŤTťtŨUũuŪUūuŬUŭuŮUůuŰUűuŲUųu",
  "ŴWŵwŶYŷyŸYŹZźzŻZżzŽZžzƠOơoƯUưuǍAǎaǏIǐiǑOǒoǓUǔuǕUǖuǗUǘuǙUǚuǛU",
  "ǜuǞAǟaǠAǡaǢÆǣæǦGǧgǨKǩkǪOǫoǬOǭoǮƷǯʒǰjǴGǵgǸNǹnǺAǻaǼÆǽæǾØǿøȀAȁa",
  "ȂAȃaȄEȅeȆEȇeȈIȉiȊIȋiȌOȍoȎOȏoȐRȑrȒRȓrȔUȕuȖUȗuȘSșsȚTțtȞHȟhȦAȧa",
  "ȨEȩeȪOȫoȬOȭoȮOȯoȰOȱoȲYȳyḀAḁaḂBḃbḄBḅbḆBḇbḈCḉcḊDḋdḌDḍdḎDḏdḐDḑd",
  "ḒDḓdḔEḕeḖEḗeḘEḙeḚEḛeḜEḝeḞFḟfḠGḡgḢHḣhḤHḥhḦHḧhḨHḩhḪHḫhḬIḭiḮIḯi",
  "ḰKḱkḲKḳkḴKḵkḶLḷlḸLḹlḺLḻlḼLḽlḾMḿmṀMṁmṂMṃmṄNṅnṆNṇnṈNṉnṊNṋnṌOṍo",
  "ṎOṏoṐOṑoṒOṓoṔPṕpṖPṗpṘRṙrṚRṛrṜRṝrṞRṟrṠSṡsṢSṣsṤSṥsṦSṧsṨSṩsṪTṫt",
  "ṬTṭtṮTṯtṰTṱtṲUṳuṴUṵuṶUṷuṸUṹuṺUṻuṼVṽvṾVṿvẀWẁwẂWẃwẄWẅwẆWẇwẈWẉw",
  "ẊXẋxẌXẍxẎYẏyẐZẑzẒZẓzẔZẕzẖhẗtẘwẙyẛſẠAạaẢAảaẤAấaẦAầaẨAẩaẪAẫaẬA",
  "ậaẮAắaẰAằaẲAẳaẴAẵaẶAặaẸEẹeẺEẻeẼEẽeẾEếeỀEềeỂEểeỄEễeỆEệeỈIỉiỊI",
  "ịiỌOọoỎOỏoỐOốoỒOồoỔOổoỖOỗoỘOộoỚOớoỜOờoỞOởoỠOỡoỢOợoỤUụuỦUủuỨU",
  "ứuỪUừuỬUửuỮUữuỰUựuỲYỳyỴYỵyỶYỷyỸYỹy",
].join('');
const FOLD = new Map();
for (let i = 0; i < FOLDS.length; i += 2) FOLD.set(FOLDS[i], FOLDS[i + 1]);
const FOLDABLE = /[\u00c0-\u024f\u1e00-\u1eff]/g;

const hasNormalize = 'e\u0301'.normalize('NFC') === '\u00e9';

/** The table's way: accented Latin letters to plain ones, combining accents dropped. */
function foldWithTable(text) {
  return String(text ?? '').replace(FOLDABLE, (c) => FOLD.get(c) ?? c).replace(MARKS, '');
}

/** Without accents: what normalize('NFD') and dropping the combining marks makes. */
function stripAccents(text) {
  return hasNormalize ? String(text ?? '').normalize('NFD').replace(MARKS, '') : foldWithTable(text);
}

// Without Intl, compared as ICU's root collation does in the cases this server
// sorts: letters before case and accents, which only break ties (or don't
// count, with sensitivity 'base'/'accent'); with `numeric`, digit runs compare
// as numbers ("Ep 9" before "Ep 10").
const RUNS = /\d+|\D+/g;
function fallbackCompare(a, b, { numeric = false, sensitivity = 'variant' } = {}) {
  const ka = stripAccents(a).toLowerCase();
  const kb = stripAccents(b).toLowerCase();
  const ra = numeric ? ka.match(RUNS) ?? [] : [ka];
  const rb = numeric ? kb.match(RUNS) ?? [] : [kb];
  for (let i = 0; i < Math.min(ra.length, rb.length); i++) {
    const x = ra[i];
    const y = rb[i];
    if (x === y) continue;
    if (numeric && /^\d/.test(x) && /^\d/.test(y)) {
      const nx = x.replace(/^0+(?=\d)/, '');
      const ny = y.replace(/^0+(?=\d)/, '');
      if (nx.length !== ny.length) return nx.length - ny.length;
      if (nx !== ny) return nx < ny ? -1 : 1;
      continue;
    }
    // One run a prefix of the other ("ep" vs "ep 2"): the shorter first.
    return x < y ? -1 : 1;
  }
  if (ra.length !== rb.length) return ra.length - rb.length;
  if (sensitivity === 'base' || sensitivity === 'accent') return 0;
  // Ties on the letters: ICU puts lower case first ("a" before "A"), then by code unit.
  const sa = String(a ?? '');
  const sb = String(b ?? '');
  if (sa === sb) return 0;
  const la = sa === sa.toLowerCase();
  const lb = sb === sb.toLowerCase();
  if (la !== lb) return la ? -1 : 1;
  return sa < sb ? -1 : 1;
}

const collators = new Map();
/** a.localeCompare(b, undefined, options), the same on a Node without ICU. */
function compareText(a, b, options = {}) {
  if (typeof Intl === 'undefined') return fallbackCompare(a, b, options);
  const key = JSON.stringify(options);
  let c = collators.get(key);
  if (!c) collators.set(key, (c = new Intl.Collator(undefined, options)));
  return c.compare(String(a ?? ''), String(b ?? ''));
}

module.exports = { stripAccents, compareText, foldWithTable, fallbackCompare, FOLD_RANGES };
