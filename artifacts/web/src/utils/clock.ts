/** 0:07.3 · 1:02:07 */
export function clock(seconds: number, digits = 1): string {
  const unit = 10 ** digits, all = Math.round(Math.max(0, seconds) * unit), whole = Math.floor(all / unit);
  const minutes = Math.floor(whole / 60), two = (n: number) => String(n).padStart(2, '0');
  const head = minutes >= 60 ? `${Math.floor(minutes / 60)}:${two(minutes % 60)}` : String(minutes);
  return `${head}:${two(whole % 60)}${digits ? '.' + String(all % unit).padStart(digits, '0') : ''}`;
}
