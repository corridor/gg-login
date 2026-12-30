// Writes docs/changelog.html from CHANGELOG.md. Run after editing the changelog:
//   node scripts/changelog.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const file = (path) => new URL(`../${path}`, import.meta.url);

const inline = (text) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((https:[^)\s"]+)\)/g, '<a href="$2">$1</a>');

// The changelog uses only headings, one-line list items and paragraphs.
const body = [];
let listing = false;
for (const line of readFileSync(file('CHANGELOG.md'), 'utf8').split('\n')) {
  const item = line.startsWith('- ');
  if (listing && !item) body.push('</ul>');
  if (!listing && item) body.push('<ul>');
  listing = item;
  const heading = /^(#{1,3}) (.*)/.exec(line);
  if (heading) body.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`);
  else if (item) body.push(`  <li>${inline(line.slice(2))}</li>`);
  else if (line.trim()) body.push(`<p>${inline(line)}</p>`);
}
if (listing) body.push('</ul>');

// The same header and footer as the About page.
const about = readFileSync(file('docs/about.html'), 'utf8');
const head = about
  .slice(0, about.indexOf('<main'))
  .replace(/<title>.*<\/title>/, '<title>Changelog - gg-login</title>')
  .replace(/(<meta name="description" content=")[^"]*/, '$1What changed in each version of gg-login.');

writeFileSync(file('docs/changelog.html'), `${head}<main class="page">\n\n${body.join('\n')}\n</main>\n</body>\n</html>\n`);
