/** `npm run dev`: the API (server/index.mjs) and Vite together; Vite proxies data to the API. */
import { spawn } from 'node:child_process';

const run = (cmd, args, shell = false) => spawn(cmd, args, { stdio: 'inherit', shell });
// `npm run dev:recorded` replays a recorded real session instead of the demo market.
const api = run(process.execPath, ['server/index.mjs', ...process.argv.slice(2)]);
const web = process.platform === 'win32'
  ? run('cmd.exe', ['/d', '/s', '/c', 'npx.cmd', 'vite'])
  : run('npx', ['vite']);
const stop = () => { api.kill(); web.kill(); process.exit(); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
api.on('exit', code => { if (code) { console.error(`API exited (${code})`); web.kill(); process.exit(code); } });
web.on('exit', code => { api.kill(); process.exit(code ?? 0); });
