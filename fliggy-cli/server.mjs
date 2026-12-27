// 飞猪只提供命令行工具。这里只开放机票和酒店查询，参数逐项校验，不经过 shell。
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('./node_modules/.bin/flyai', import.meta.url));
const place = /^[\p{Script=Han}A-Za-z0-9 ·（）()]{1,40}$/u, date = /^\d{4}-\d{2}-\d{2}$/, number = /^\d{1,6}$/;
const commands = {
  '/flights': ['search-flight', { origin: place, destination: place, 'dep-date': date }, {
    'back-date': date, 'journey-type': /^[12]$/, 'dep-hour-start': number, 'dep-hour-end': number, 'sort-type': /^[1-8]$/ }],
  '/hotels': ['search-hotel', { 'dest-name': place, 'check-in-date': date, 'check-out-date': date }, {
    'poi-name': place, 'hotel-stars': /^[1-5](,[1-5]){0,4}$/, 'max-price': number, sort: /^(distance_asc|rate_desc|price_asc|price_desc|no_rank)$/ }]
};
const run = (args) => new Promise((resolve, reject) => execFile(cli, args, { timeout: 12000, maxBuffer: 2 << 20 },
  (error, stdout) => error ? reject(error) : resolve(stdout)));
if (process.env.FLYAI_API_KEY) await run(['config', 'set', 'FLYAI_API_KEY', process.env.FLYAI_API_KEY]).catch(() => console.error('飞猪 API key 写入失败，继续使用体验模式'));

let active = 0;
createServer(async (request, response) => {
  const reply = (status, body) => { response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); response.end(typeof body === 'string' ? body : JSON.stringify(body)); };
  if (request.url === '/health') return reply(200, { ok: true });
  const command = request.method === 'POST' && commands[request.url];
  if (!command) return reply(404, { error: 'not_found' });
  let text = '';
  for await (const chunk of request) { text += chunk; if (text.length > 4000) return reply(413, { error: 'too_large' }); }
  let input;
  try { input = JSON.parse(text); } catch { return reply(400, { error: 'invalid_input' }); }
  const [name, required, optional] = command, rules = { ...required, ...optional };
  const entries = Object.entries(input || {}).map(([key, value]) => [key, String(value)]);
  if (Object.keys(required).some((key) => !(key in input)) || entries.some(([key, value]) => !Object.hasOwn(rules, key) || !rules[key].test(value))) return reply(400, { error: 'invalid_input' });
  if (active >= 4) return reply(429, { error: 'busy' });
  active++;
  try {
    const output = await run([name, ...entries.flatMap(([key, value]) => [`--${key}`, value])]);
    JSON.parse(output); reply(200, output);
  } catch { reply(502, { error: 'unavailable' }); } finally { active--; }
}).listen(Number(process.env.PORT) || 8080, process.env.HOST || '127.0.0.1');
