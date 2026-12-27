import { describe, expect, it } from 'vitest';
import { checkDocs } from './docs.ts';

const check = (readme: string, allowed?: Parameters<typeof checkDocs>[1]) =>
  checkDocs(
    new Map([
      ['README.md', readme],
      [
        'docs/guide.md',
        '# Guide\n\n## Same\n\n## Same\n\n<a id="custom"></a>\n\n[home](../README.md)\n',
      ],
      ['docs/my image.png', ''],
    ]),
    allowed,
  );

describe('checkDocs', () => {
  it.each([
    '[file](docs/guide.md)',
    '[anchor](docs/guide.md#guide)',
    '[repeated heading](docs/guide.md#same-1)',
    '[HTML anchor](docs/guide.md#custom)',
    '[root](/docs/guide.md)',
    '[directory](docs/)',
    '[own heading](#title)\n\n# Title',
    '![image](docs/my%20image.png)',
    '[reference][ref]\n\n[ref]: docs/guide.md',
    '[external](https://example.com/missing)',
    '`[code](missing.md)`',
    '<a href="docs/guide.md#same">HTML link</a>',
    '<!-- <a href="missing.md">comment</a> -->',
    '\\[escaped][nope] and matrix[0][1]',
    '```json\n{ "valid": true }\n```',
    '```jsonc\n{ /* not JSON */ }\n```',
  ])('accepts %j', (readme) => {
    expect(check(readme)).toEqual([]);
  });

  it.each([
    ['[file](missing.md)', 'README.md:1: broken link: missing.md'],
    [
      '\n[anchor](docs/guide.md#nope)',
      'README.md:2: broken anchor: docs/guide.md#nope',
    ],
    ['[own](#nope)', 'README.md:1: broken anchor: #nope'],
    ['[case](docs/Guide.md)', 'README.md:1: broken link: docs/Guide.md'],
    [
      '[outside](../other/README.md)',
      'README.md:1: broken link: ../other/README.md',
    ],
    ['![image](missing.png)', 'README.md:1: broken link: missing.png'],
    ['[ref]: missing.md', 'README.md:1: broken link: missing.md'],
    ['[slash](docs/guide.md/)', 'README.md:1: broken link: docs/guide.md/'],
    ['<a href="missing.md">x</a>', 'README.md:1: broken link: missing.md'],
    ["<img src='missing.png'>", 'README.md:1: broken link: missing.png'],
    ['[a][nope]', 'README.md:1: undefined reference: [a][nope]'],
    ['[bad](%ZZ)', 'README.md:1: malformed link: %ZZ'],
    [
      '| a |\n| --- |\n| [cell](missing.md) |',
      'README.md:3: broken link: missing.md',
    ],
  ])('rejects %j', (readme, problem) => {
    expect(check(readme)).toEqual([problem]);
  });

  it('rejects an invalid JSON block', () => {
    const problems = check('```json\n{ "a": 1, }\n```');
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^README\.md:1: invalid JSON block: /);
  });

  it('allows only the exact listed link', () => {
    const allowed = [
      { file: 'README.md', target: 'missing.md', reason: 'test' },
    ];
    expect(check('[a](missing.md)', allowed)).toEqual([]);
    expect(check('[a](missing.md)\n[b](other.md)', allowed)).toEqual([
      'README.md:2: broken link: other.md',
    ]);
  });

  it('rejects a stale allowlist entry', () => {
    const allowed = [
      { file: 'README.md', target: 'docs/guide.md', reason: 'test' },
    ];
    expect(check('[a](docs/guide.md)', allowed)).toEqual([
      'README.md: allowlisted link is no longer broken, remove the entry: docs/guide.md',
    ]);
  });
});
