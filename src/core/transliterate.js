
const CONSONANTS = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh',
  'ष': 'sh', 'स': 's', 'ह': 'h', 'ळ': 'l',
};
const NUKTA_FORMS = { 'क': 'q', 'ख': 'kh', 'ग': 'gh', 'ज': 'z', 'ड': 'r', 'ढ': 'rh', 'फ': 'f', 'य': 'y' };
const VOWEL_SIGNS = { 'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॅ': 'e', 'ॉ': 'o' };
const VOWELS = { 'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ॲ': 'e', 'ऑ': 'o' };
const NUKTA = '़';
const VIRAMA = '्';
const DEVANAGARI_DIGITS = '०१२३४५६७८९';

function toAksharas(word) {
  const aksharas = [];
  for (let i = 0; i < word.length; i++) {
    const ch = word[i];
    if (CONSONANTS[ch]) {
      let c = CONSONANTS[ch];
      if (word[i + 1] === NUKTA) { c = NUKTA_FORMS[ch] || c; i++; }
      const next = word[i + 1];
      if (next === VIRAMA) { aksharas.push({ c, v: '' }); i++; }
      else if (VOWEL_SIGNS[next]) { aksharas.push({ c, v: VOWEL_SIGNS[next] }); i++; }
      else aksharas.push({ c, v: 'a', schwa: true });
    } else if (VOWELS[ch]) {
      aksharas.push({ c: '', v: VOWELS[ch] });
    } else if ((ch === 'ं' || ch === 'ँ' || ch === 'ः') && aksharas.length) {
      aksharas[aksharas.length - 1].tail = ch === 'ः' ? 'h' : 'n';
    }
  }
  return aksharas;
}

/**
 * Romanises one Devanagari word using Hindi schwa deletion
 * (word-final inherent "a", and medial "a" between a vowel and a consonant carrying a vowel sign).
 * @example transliterateWord('कमरे') // 'kamre'
 */
export function transliterateWord(word) {
  const ak = toAksharas(word);
  const last = ak[ak.length - 1];
  if (ak.length > 1 && last.schwa && !last.tail) last.v = '';
  for (let i = 1; i < ak.length - 1; i++) {
    if (ak[i].schwa && !ak[i].tail && ak[i - 1].v && ak[i + 1].v && !ak[i + 1].schwa) ak[i].v = '';
  }
  return ak.map((a) => a.c + a.v + (a.tail || '')).join('');
}

/** Converts Devanagari digits, dandas and words in mixed text to Roman script; other text is untouched. */
export function transliterate(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)))
    .replace(/[।॥]/g, '.')
    .replace(/[ऀ-ॿ]+/g, transliterateWord);
}
