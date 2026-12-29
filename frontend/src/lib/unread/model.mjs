// Multinomial naive Bayes. The checkpoint stores only training-set counts.
export function features(text) {
  const words = text.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}\p{N}'’-]+|[?,:]/gu) || [];
  const keys = [];
  for (let i = 0; i < words.length; i++) {
    keys.push('w:' + words[i]);
    if (i) keys.push('b:' + words[i-1] + ' ' + words[i]);
    const padded = '^' + words[i] + '$';
    for (const width of [3, 4]) {
      for (let j = 0; j + width <= padded.length; j++) keys.push('c:' + padded.slice(j, j+width));
    }
  }
  return [...new Set(keys)];
}

export function predict(model, text) {
  const keys = features(text).filter(k => Object.hasOwn(model.vocab,k));
  if (!keys.length) return {label:'other', confidence:0};
  const scores = model.classes.map((c,i) => {
    const denominator = model.totals[i] + model.vocabSize;
    let score = Math.log(model.docs[i] / model.documents);
    for (const k of keys) score += Math.log(((model.vocab[k][i] || 0) + 1) / denominator);
    return {label:c, score};
  }).sort((a,b) => b.score-a.score);
  // Geometric mean likelihood ratio moderates overconfidence from overlapping n-grams.
  const margin = (scores[0].score - scores[1].score) / Math.sqrt(keys.length);
  return {label:scores[0].label, confidence:1 / (1 + Math.exp(-margin))};
}
