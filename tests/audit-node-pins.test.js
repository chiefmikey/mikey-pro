import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  nodePinProblems,
  nodePins,
  outgrown,
} from '../scripts/audit-node-pins.mjs';

const lockOf = (packages) => ({ packages });
const tool = (version, node, extra = {}) => ({
  engines: { node },
  version,
  ...extra,
});
const vite = 'node_modules/vite';
const before = lockOf({ [vite]: tool('5.0.0', '^18.0.0 || >=20.0.0') });
const after = lockOf({ [vite]: tool('8.4.5', '^20.19.0 || >=22.12.0') });
const pin = (version) => [{ file: 'ci.yml', version }];

describe('nodePins', () => {
  it('reads workflow, matrix, container, image and version-file pins', () => {
    expect.assertions(4);

    expect(
      nodePins(
        '.github/workflows/ci.yml',
        "node-version: '18'\ncontainer: node:20.11\nnode-version: [16.x, 22]",
      ).toSorted(),
    ).toStrictEqual(['16.x', '18', '20.11', '22']);
    expect(
      nodePins(
        'Dockerfile',
        'FROM --platform=$B node:18-alpine AS a\nFROM nginx',
      ),
    ).toStrictEqual(['18']);
    expect(nodePins('.nvmrc', 'v20\n')).toStrictEqual(['20']);
    expect(nodePins('.nvmrc', 'lts/*')).toStrictEqual([]);
  });
});

describe('outgrown', () => {
  it('reports a package the pinned Node is too old for', () => {
    expect.assertions(1);

    expect(outgrown(pin('18'), before, after)).toStrictEqual([
      'ci.yml asks for Node 18, too old for 1 package(s): vite@8.4.5 needs ^20.19.0 || >=22.12.0',
    ]);
  });

  it('reads a bare major as the newest release of that line', () => {
    expect.assertions(2);

    expect(outgrown(pin('20'), before, after)).toStrictEqual([]);
    expect(outgrown(pin('20.11.1'), before, after)).toHaveLength(1);
  });

  it('ignores what was already too new, and platform binaries', () => {
    expect.assertions(2);

    const old = lockOf({ [vite]: tool('7.0.0', '>=20.0.0') });
    const binary = lockOf({
      'node_modules/@img/sharp-win32-ia32': tool('0.35.6', '^20.9.0', {
        cpu: ['ia32'],
        os: ['win32'],
      }),
    });

    expect(outgrown(pin('18'), old, after)).toStrictEqual([]);
    expect(outgrown(pin('22'), lockOf({}), binary)).toStrictEqual([]);
  });
});

describe('nodePinProblems', () => {
  let tree;
  const write = async (file, text) => {
    await mkdir(path.dirname(path.join(tree, file)), { recursive: true });
    await writeFile(path.join(tree, file), text);
  };
  const git = (...arguments_) =>
    execFileSync('git', [
      '-C',
      tree,
      '-c',
      'maintenance.auto=false',
      '-c',
      'gc.auto=0',
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.com',
      ...arguments_,
    ]);

  beforeAll(async () => {
    tree = await mkdtemp(path.join(os.tmpdir(), 'pins-'));
    await write('package-lock.json', JSON.stringify(before));
    await write('server/Dockerfile', 'FROM node:18\n');
    git('init', '--quiet');
    git('add', '.');
    git('commit', '--quiet', '--no-verify', '-m', 'base');
    await write('package-lock.json', JSON.stringify(after));
  });

  afterAll(async () => {
    await rm(tree, { force: true, recursive: true });
  });

  it('applies an image pin only to its own folder, a workflow to all', async () => {
    expect.assertions(2);

    await expect(
      nodePinProblems(tree, 'package-lock.json'),
    ).resolves.toStrictEqual([]);

    await write('.gitea/workflows/ci.yml', "node-version: '18'\n");
    git('add', '.gitea');

    await expect(
      nodePinProblems(tree, 'package-lock.json'),
    ).resolves.toHaveLength(1);
  });
});
