#!/usr/bin/env node

import { execSync } from 'node:child_process';

function getLatestTag() {
  try {
    return execSync('git describe --tags --abbrev=0', {
      encoding: 'utf8',
    }).trim();
  } catch {
    return null;
  }
}

function getCommitsSinceTag(tag) {
  if (!tag) {
    return execSync('git log --pretty=format:"%s"', { encoding: 'utf8' })
      .trim()
      .split('\n')
      .slice(0, 50);
  }

  return execSync(`git log ${tag}..HEAD --pretty=format:"%s"`, {
    encoding: 'utf8',
  })
    .trim()
    .split('\n')
    .filter(Boolean);
}

// First match wins, so the order of these entries matters.
const CATEGORY_MATCHERS = [
  { includes: ['breaking', '!:'], name: 'breaking' },
  { includes: ['feature', 'add'], name: 'features', prefix: 'feat' },
  { includes: ['bug', 'issue'], name: 'fixes', prefix: 'fix' },
  { includes: ['readme', 'documentation'], name: 'docs', prefix: 'docs' },
];

function categoryOf(commit) {
  const lower = commit.toLowerCase();
  const match = CATEGORY_MATCHERS.find(
    ({ includes, prefix }) =>
      (prefix && lower.startsWith(prefix)) ||
      includes.some((word) => lower.includes(word)),
  );
  return match?.name ?? 'chore';
}

function categorizeCommits(commits) {
  const categories = {
    breaking: [],
    chore: [],
    docs: [],
    features: [],
    fixes: [],
  };

  for (const commit of commits) {
    categories[categoryOf(commit)].push(commit);
  }

  return categories;
}

function formatCommitMessage(commit) {
  // Remove type prefix if present (feat:, fix:, etc.)
  return commit
    .replace(
      // eslint-disable-next-line security/detect-unsafe-regex -- the input is one commit subject from this repository
      /^(feat|fix|docs|chore|refactor|style|test|build|ci|perf|revert)(\(.+\))?:\s*/iu,
      '',
    )
    .trim();
}

function formatSection(title, commits) {
  if (commits.length === 0) {
    return '';
  }

  const items = commits
    .map((commit) => `- ${formatCommitMessage(commit)}\n`)
    .join('');
  return `## ${title}\n\n${items}\n`;
}

function generateReleaseNotes(version, previousTag = null) {
  const commits = getCommitsSinceTag(previousTag);
  const { breaking, chore, docs, features, fixes } = categorizeCommits(commits);

  let notes = `🚀 **Mikey Pro Style Guide v${version}**\n\n`;

  notes += formatSection('⚠️ Breaking Changes', breaking);
  notes += formatSection('✨ Features', features);
  notes += formatSection('🐛 Fixes', fixes);
  notes += formatSection('📚 Documentation', docs);
  // A long tail of chores is noise, so it is left out entirely.
  if (chore.length <= 10) {
    notes += formatSection('🔧 Other Changes', chore);
  }

  notes += '## 📦 Packages Published\n\n';
  notes += `- \`@mikey-pro/eslint-config@${version}\`\n`;
  notes += `- \`@mikey-pro/eslint-config-react@${version}\`\n`;
  notes += `- \`@mikey-pro/eslint-config-vue@${version}\`\n`;
  notes += `- \`@mikey-pro/eslint-config-svelte@${version}\`\n`;
  notes += `- \`@mikey-pro/eslint-config-angular@${version}\`\n`;
  notes += `- \`@mikey-pro/prettier-config@${version}\`\n`;
  notes += `- \`@mikey-pro/stylelint-config@${version}\`\n`;
  notes += `- \`@mikey-pro/ruff-config@${version}\` (npm)\n`;
  notes += `- \`mikey-pro-ruff-config@${version}\` (PyPI)\n`;
  notes += `- \`mikey-pro@${version}\`\n`;

  return notes;
}

async function main() {
  const version = process.argv[2];

  if (!version) {
    console.error('Usage: node generate-release-notes.js <version>');
    process.exit(1);
  }

  const previousTag = getLatestTag();
  const notes = generateReleaseNotes(version, previousTag);

  console.log(notes);

  // Output for GitHub Actions
  if (process.env.GITHUB_OUTPUT) {
    const { appendFile } = await import('node:fs/promises');
    // Use heredoc format for multiline output
    await appendFile(
      process.env.GITHUB_OUTPUT,
      `release_notes<<EOF\n${notes}\nEOF\n`,
    );
  }
}

try {
  await main();
} catch (error) {
  console.error('Error:', error);
  process.exit(1);
}
