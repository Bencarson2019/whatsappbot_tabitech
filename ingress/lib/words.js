/** Lower case, no accents, plain spaces: how customers' words are compared. Same folding as wa_fold() in db/18. */
export const fold = (text) => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ').trim();

/** Folded, without punctuation around it: "  Prix ?! " becomes "prix". */
export const foldPhrase = (text) => fold(text).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
