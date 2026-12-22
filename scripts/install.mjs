#!/usr/bin/env node
/**
 * Cross-platform installer for MarketFlow (Windows, macOS, Linux).
 * Checks Node.js (>=22.18) and npm, installs dependencies safely via `npm ci`,
 * builds the production bundle, and prepares local data storage
 * without touching any existing saved API credentials.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIN_MAJOR = 22;
const MIN_MINOR = 18;
const checkOnly = process.argv.includes('--check');
const ifNeeded = process.argv.includes('--if-needed');
const forceRebuild = process.argv.includes('--rebuild');

export function checkNodeVersion(version = process.versions.node) {
  const [major, minor] = version.split('.').map(Number);
  const ok = major > MIN_MAJOR || (major === MIN_MAJOR && minor >= MIN_MINOR);
  return { ok, version, required: `${MIN_MAJOR}.${MIN_MINOR}.0` };
}

function runNpm(args) {
  const isWin = process.platform === 'win32';
  const res = isWin
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', 'npm.cmd', ...args], { cwd: ROOT, stdio: 'inherit' })
    : spawnSync('npm', args, { cwd: ROOT, stdio: 'inherit' });
  return res.status === 0;
}

function main() {
  const osName = process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux';
  console.log(`MarketFlow Installer (${osName} · ${process.arch})`);

  const nodeCheck = checkNodeVersion();
  if (!nodeCheck.ok) {
    console.error(`\nNode.js ${nodeCheck.required} or newer is required (found ${nodeCheck.version}).`);
    console.error('Please install Node.js 22 LTS from https://nodejs.org/ and re-run this installer.');
    process.exit(1);
  }
  console.log(`  ok   Node.js ${nodeCheck.version}`);

  const npmCheck = process.platform === 'win32'
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', 'npm.cmd', '--version'], { encoding: 'utf8' })
    : spawnSync('npm', ['--version'], { encoding: 'utf8' });
  if (npmCheck.status !== 0) {
    console.error('\nnpm was not found on your PATH. Reinstall Node.js 22 LTS from https://nodejs.org/.');
    process.exit(1);
  }
  console.log(`  ok   npm ${npmCheck.stdout.trim()}`);

  if (checkOnly) {
    console.log('\nPrerequisite check passed.');
    return;
  }

  const hasDeps = fs.existsSync(path.join(ROOT, 'node_modules', 'react'))
    && fs.existsSync(path.join(ROOT, 'node_modules', 'vite'));
  if (!hasDeps || !ifNeeded || forceRebuild) {
    console.log('\nInstalling dependencies...');
    const cmd = fs.existsSync(path.join(ROOT, 'package-lock.json')) ? ['ci'] : ['install'];
    if (!runNpm(cmd)) {
      console.error('\nDependency installation failed. Check your internet connection and try again.');
      process.exit(1);
    }
  } else {
    console.log('  ok   node_modules already present');
  }

  const hasDist = fs.existsSync(path.join(ROOT, 'dist', 'index.html'));
  if (!hasDist || !ifNeeded || forceRebuild) {
    console.log('\nBuilding MarketFlow...');
    if (!runNpm(['run', 'build'])) {
      console.error('\nBuild failed. Please report the output above.');
      process.exit(1);
    }
  } else {
    console.log('  ok   production build (dist/) already present');
  }

  // Ensure local data directory exists without overwriting saved config.enc.json
  fs.mkdirSync(path.join(ROOT, 'server', 'data'), { recursive: true });
  console.log('  ok   local data folder ready (server/data)');

  console.log('\nInstallation complete!');
  console.log(process.platform === 'win32'
    ? 'Start MarketFlow anytime by double-clicking start.bat or running: npm run launch'
    : 'Start MarketFlow anytime by running: sh start.sh  (or: npm run launch)');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
