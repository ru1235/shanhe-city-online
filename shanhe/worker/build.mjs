import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const read = (name) => readFileSync(new URL(name, root), 'utf8');
const regions = read('dist/regions.js');
const split = regions.indexOf('const questions = ');
if (split === -1) throw new Error('Question bank missing');
const questions = JSON.stringify(Function(`${regions}\nreturn questions;`)().map(({ question, answers }) => ({ question, answers })));
const browserRegions = `${regions.slice(0, split)}const questions = ${questions};\n`;
const asset = (type, body) => ({ type, body });
const js = 'text/javascript; charset=utf-8';
const web = {
  '/index.html': asset('text/html; charset=utf-8', read('dist/index.html')),
  '/style.css': asset('text/css; charset=utf-8', read('dist/style.css')),
  '/regions.js': asset(js, browserRegions),
  '/cities.js': asset(js, read('dist/cities.js')),
  '/match-play.js': asset(js, read('dist/match-play.js')),
  '/skills.js': asset(js, read('dist/skills.js')),
  '/game.js': asset(js, read('dist/game.js')),
  '/ui.js': asset(js, read('dist/ui.js')),
  '/play-ui.js': asset(js, read('dist/play-ui.js')),
  '/skills-ui.js': asset(js, read('dist/skills-ui.js')),
  '/chat.js': asset(js, read('dist/chat.js')),
  '/online.js': asset(js, read('dist/online.js')),
  '/shanshui.jpg': asset('image/jpeg', readFileSync(new URL('dist/shanshui.jpg', root)).toString('base64')),
  '/card-art.jpg': asset('image/jpeg', readFileSync(new URL('dist/card-art.jpg', root)).toString('base64')),
};
const output = fileURLToPath(new URL('dist/server/', root));
mkdirSync(output, { recursive: true });
const bundle = `const WEB_ASSETS = ${JSON.stringify(web)};\n${regions}\n${read('dist/cities.js')}\n${read('dist/match-play.js')}\n${read('dist/skills.js')}\n${read('dist/game.js')}\n${read('worker/rooms.js')}`;
writeFileSync(new URL('dist/server/index.js', root), bundle);
