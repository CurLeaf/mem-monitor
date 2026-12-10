#!/usr/bin/env node
'use strict';

// 在终端里开关「开机自启」。写出的 .desktop 与 app 内开关完全一致。
//
//   npm run autostart:enable
//   npm run autostart:disable
//   npm run autostart:status

const fs = require('fs');
const path = require('path');
const { autostartFile, isEnabled, enable, disable } = require('../src/autostart');
const { normalizeLocale, translate } = require('../src/locales');

const ROOT = path.join(__dirname, '..');

function electronBinary() {
  // 与 bin/mem-monitor 一致：先按 electron 的 path.txt 找真正的可执行文件，
  // 没有 path.txt 的旧版本再回退到 electron 包导出的路径。
  const dist = path.join(ROOT, 'node_modules', 'electron', 'dist');
  let name = 'electron';
  try {
    name = fs.readFileSync(path.join(ROOT, 'node_modules', 'electron', 'path.txt'), 'utf8').trim() || name;
  } catch {
    // 没有 path.txt 就走下面的回退
  }
  const binary = path.join(dist, name);
  if (fs.existsSync(binary)) return binary;
  return require('electron');
}

function entryArgs() {
  const locale = normalizeLocale(
    process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || ''
  );
  return {
    name: translate(locale, 'app.name'),
    comment: translate(locale, 'autostart.comment'),
    execPath: electronBinary(),
    appPath: ROOT,
  };
}

function readExecLine(file) {
  try {
    return (
      fs
        .readFileSync(file, 'utf8')
        .split('\n')
        .find((line) => line.startsWith('Exec=')) || ''
    );
  } catch {
    return '';
  }
}

function missingTarget(execLine) {
  const quoted = [...execLine.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  return quoted.find((target) => !fs.existsSync(target)) || '';
}

function printStatus() {
  const file = autostartFile();
  if (!isEnabled()) {
    console.log('Launch at login: disabled');
    console.log(`  expected file: ${file}`);
    return;
  }
  const execLine = readExecLine(file);
  console.log('Launch at login: enabled');
  console.log(`  file: ${file}`);
  console.log(`  ${execLine}`);
  const missing = missingTarget(execLine);
  if (missing) {
    console.log(`  warning: ${missing} no longer exists`);
  }
}

function main() {
  const command = process.argv[2] || 'status';

  if (command === 'enable') {
    let file;
    try {
      file = enable(entryArgs());
    } catch (error) {
      console.error(`Failed to write autostart entry: ${error.message}`);
      process.exit(1);
    }
    console.log('Launch at login: enabled');
    console.log(`  file: ${file}`);
    console.log(`  ${readExecLine(file)}`);
    return;
  }

  if (command === 'disable') {
    console.log('Launch at login: disabled');
    console.log(`  removed: ${disable()}`);
    return;
  }

  if (command === 'status') {
    printStatus();
    return;
  }

  console.error(`Unknown command: ${command}`);
  console.error('Usage: npm run autostart:enable | autostart:disable | autostart:status');
  process.exit(64);
}

main();
