import { createHash } from 'node:crypto';

export const revision = text => createHash('sha256').update(text).digest('hex').slice(0, 24);

const marker = '[❯›>●→▸▶➤]';
const numberedOption = new RegExp(`^(\\s*)(${marker}\\s*)?(?:(\\d{1,2})[.)]|\\((\\d{1,2})\\))\\s+(.+?)\\s*$`, 'u');
const otherLabel = /^(?:other\b|type something\b|type your own\b|enter your own\b|기타(?:\s|$|[(:：])|직접 입력(?:\s|$|[(:：]))/iu;
const bareOther = new RegExp(`^(\\s*)(${marker}\\s*)?(.+?)\\s*$`, 'u');
function cleanLine(line) {
  return line.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\r$/, '')
    .replace(/^(\s*)[│┃║]\s?/u, '$1').replace(/\s*[│┃║]\s*$/u, '');
}
const border = /^[─━═\-┌┐└┘┼┤├┬┴╭╮╰╯+\s]+$/u;

// Keep descriptions and wrapped labels inside the menu. Still require a single
// explicit selection and every row in order: never guess the selection from prose.
export function parseChoices(text) {
  const groups = []; let group = [], column = 0;
  const finish = () => { if (group.length) groups.push(group); group = []; };
  for (const raw of text.split('\n')) {
    const line = cleanLine(raw), match = line.match(numberedOption);
    if (match) {
      const number = Number(match[3] || match[4]);
      // A fresh 1 starts another question, rather than joining an earlier list.
      if (number === 1 && group.length) finish();
      if (!group.length) column = match[1].length + (match[2]?.length || 0);
      const label = match[5].trim();
      group.push({ number, label, selected: Boolean(match[2]), ...(otherLabel.test(label) ? { kind: 'other' } : {}) });
      continue;
    }
    if (!group.length || !line.trim() || border.test(line)) continue;
    const other = line.match(bareOther);
    // Some question widgets leave the final free-text option unnumbered.
    if (other && otherLabel.test(other[3]) && other[1].length + (other[2]?.length || 0) === column) {
      group.push({ number: group.at(-1).number + 1, label: other[3], selected: Boolean(other[2]), kind: 'other' });
    } else if (line.match(/^\s*/u)[0].length > column) {
      const last = group.at(-1);
      last.description = ((last.description ? last.description + '\n' : '') + line.trim()).slice(0, 1500);
    } else finish();
  }
  finish();
  // Never fall back to an older/partial menu when a later list is incomplete.
  const menu = groups.at(-1);
  return menu && menu.length >= 2 && menu.length <= 12 && menu.filter(c => c.selected).length === 1 && menu.every((c, i) => c.number === i + 1) ? menu : [];
}

export function readableScreen(text) {
  return text.split('\n').filter(line => {
    const trimmed = line.trim();
    return !/^[─━═\-│╭╮╰╯┌┐└┘┼┤├┬┴ ]{4,}$/u.test(trimmed)
      && !/^(\? for shortcuts|shift\+tab to|Tip:|Context left:)/i.test(trimmed);
  }).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
