// Monetary inputs from current INR listings have at most two fractional digits.
const decimal = /^(\d+)(?:\.(\d{1,2}))?$/;
export function reviewedRentalQuote(rate, unit, start, end, currency='INR') {
  const match = decimal.exec(String(rate));
  const duration = Date.parse(end) - Date.parse(start);
  const quantum = {HOURLY:3600000,DAILY:86400000,MONTHLY:2592000000}[unit];
  if (currency!=='INR' || !match || !quantum || !Number.isFinite(duration) || duration<=0) return null;
  const paise=BigInt(match[1])*100n+BigInt((match[2] || '').padEnd(2,'0'));
  const total=paise*BigInt(Math.ceil(duration/quantum));
  if (paise<=0n || paise>9999999999n || total>9999999999n) return null;
  const major=n=>String(n/100n)+'.'+String(n%100n).padStart(2,'0');
  return {currency,unitPrice:major(paise),totalAmount:major(total)};
}
export function recordedMoney(amount,currency) {
  if (amount==null || !decimal.test(String(amount))) return 'Unavailable';
  const [whole,fraction='']=String(amount).split('.');
  const number=BigInt(whole).toLocaleString('en-IN')+(fraction ? '.'+fraction.padEnd(2,'0'):'');
  return currency==='INR'?'₹'+number:currency && /^[A-Z]{3}$/.test(currency)?currency+' '+number:number+' (currency unrecorded)';
}
export function eventAmount(minor,currency,legacy) {
  if (currency==='INR' && Number.isSafeInteger(minor) && minor>=0) {
    const paise=BigInt(minor);return recordedMoney(String(paise/100n)+'.'+String(paise%100n).padStart(2,'0'),'INR');
  }
  return recordedMoney(legacy,null);
}
