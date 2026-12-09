// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Every POS release's notes (`.github/releases/pos-vX.Y.Z.md`, the body of the
// GitHub Release and the message of its tag) end with a short «Як встановити»:
// the one-line install command for macOS, for Ubuntu/Debian and for Windows.
// The builds are not signed, so a browser download is the wrong way in on all
// three — the scripts are the right one, and the release page is where an
// owner looks for it.
//
// If this test fails on your new notes, paste INSTALL_SECTION below at the very
// end of the file, as it is. The till shows only the first lines of the notes
// (HardwarePage, `line-clamp-3`), so the section never reaches its screen.

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../..');
const NOTES_DIR = path.join(ROOT, '.github/releases');

const MAC_COMMAND =
  'curl -fsSL https://raw.githubusercontent.com/merenkoff/tiktok-live/main/pos/scripts/install-macos.sh | bash';
// wget, not curl: a fresh Ubuntu desktop has wget and no curl.
const LINUX_COMMAND =
  'wget -qO- https://raw.githubusercontent.com/merenkoff/tiktok-live/main/pos/scripts/install-linux.sh | bash';
// `irm | iex` runs the text in memory, so the execution policy does not stop it.
const WINDOWS_COMMAND =
  'irm https://raw.githubusercontent.com/merenkoff/tiktok-live/main/pos/scripts/install-windows.ps1 | iex';

const HEADING = '## Як встановити';

/** What every release's notes end with. Copy it as is. */
const INSTALL_SECTION = `${HEADING}

**macOS** — відкрийте «Термінал» і вставте:

\`\`\`bash
${MAC_COMMAND}
\`\`\`

**Ubuntu / Debian** — відкрийте «Термінал» і вставте:

\`\`\`bash
${LINUX_COMMAND}
\`\`\`

**Windows** — відкрийте PowerShell (меню «Пуск» → «PowerShell») і вставте:

\`\`\`powershell
${WINDOWS_COMMAND}
\`\`\`

Уже встановлена каса оновлюється з програми: «Обладнання» → «Встановити оновлення» (на Linux система спитає пароль адміністратора). Немає такої кнопки — запустіть команду ще раз: вона поставить нову версію поверх старої.
`;

/**
 * The last release whose notes were written before the rule. Notes of any
 * later version must carry the section; older ones stay as they were published.
 */
const LAST_WITHOUT_SECTION = '2.11.0';

function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

/** Why these notes do not end with the install section, or null when they do. */
function installSectionProblem(text: string): string | null {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const headings = lines.map((line, i) => ({ line: line.trim(), i })).filter((h) => /^##\s/.test(h.line));
  const at = headings.findIndex((h) => h.line === HEADING);
  if (at < 0) return `немає розділу «${HEADING}»`;
  if (at !== headings.length - 1) {
    return `розділ «${HEADING}» не останній — після нього ще «${headings[headings.length - 1].line}»`;
  }
  const section = lines.slice(headings[at].i + 1).map((line) => line.trim());
  if (!section.includes(MAC_COMMAND)) return 'у розділі немає команди для macOS';
  if (!section.includes(LINUX_COMMAND)) return 'у розділі немає команди для Ubuntu / Debian';
  if (!section.includes(WINDOWS_COMMAND)) return 'у розділі немає команди для Windows';
  return null;
}

const notes = readdirSync(NOTES_DIR)
  .map((name) => ({ name, version: /^pos-v(\d+\.\d+\.\d+)\.md$/.exec(name)?.[1] }))
  .filter((n): n is { name: string; version: string } => Boolean(n.version))
  .filter((n) => compareVersions(n.version, LAST_WITHOUT_SECTION) > 0);

describe('release notes end with «Як встановити»', () => {
  it('the check accepts the section and refuses notes without it', () => {
    const body = 'Що нового.\n\n## Друк\n\nТекст.\n';
    expect(installSectionProblem(`${body}\n${INSTALL_SECTION}`)).toBeNull();
    expect(installSectionProblem(body)).toMatch(/немає розділу/);
    expect(installSectionProblem(`${body}\n${INSTALL_SECTION}\n## Ще одне\n`)).toMatch(/не останній/);
    expect(installSectionProblem(`${body}\n${INSTALL_SECTION.replace(LINUX_COMMAND, '')}`)).toMatch(
      /Ubuntu/
    );
    expect(installSectionProblem(`${body}\n${INSTALL_SECTION.replace(MAC_COMMAND, '')}`)).toMatch(
      /macOS/
    );
    expect(installSectionProblem(`${body}\n${INSTALL_SECTION.replace(WINDOWS_COMMAND, '')}`)).toMatch(
      /Windows/
    );
  });

  it('reads the notes folder (a wrong path would check nothing)', () => {
    expect(readdirSync(NOTES_DIR).some((name) => name === `pos-v${LAST_WITHOUT_SECTION}.md`)).toBe(true);
  });

  for (const { name } of notes) {
    it(name, () => {
      const problem = installSectionProblem(readFileSync(path.join(NOTES_DIR, name), 'utf8'));
      expect(
        problem,
        `.github/releases/${name}: ${problem}.\n` +
          `Додайте в самий кінець файлу цей розділ, як є:\n\n${INSTALL_SECTION}`
      ).toBeNull();
    });
  }

  it('the commands name scripts that exist and say the same about themselves', () => {
    for (const [command, script, runner] of [
      [MAC_COMMAND, 'pos/scripts/install-macos.sh', 'bash'],
      [LINUX_COMMAND, 'pos/scripts/install-linux.sh', 'bash'],
      [WINDOWS_COMMAND, 'pos/scripts/install-windows.ps1', 'iex'],
    ]) {
      expect(command).toContain(`/main/${script} | ${runner}`);
      // Each script's header shows the command to run it; keep the two in step.
      expect(readFileSync(path.join(ROOT, script), 'utf8')).toContain(command);
    }
  });

  it('the placeholder body of a release with no notes carries the commands too', () => {
    const workflow = readFileSync(path.join(ROOT, '.github/workflows/pos-release.yml'), 'utf8');
    expect(workflow).toContain(MAC_COMMAND);
    expect(workflow).toContain(LINUX_COMMAND);
    expect(workflow).toContain(WINDOWS_COMMAND);
  });
});
