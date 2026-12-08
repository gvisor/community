// Tests for governance_change.js. Run with:
//   node --test .github/workflows/governance_change_test.js

const assert = require('node:assert/strict');
const {test} = require('node:test');

const run = require('./governance_change.js');
const {CONTEXT, MARKER, CHARTER_URL, evaluate, commentBody} = run;

// The time base of the tests.
const T0 = '2026-12-01T10:00:00Z';
const DAY = 24 * 60 * 60 * 1000;
const at = (days) => new Date(Date.parse(T0) + days * DAY);
const files = (...names) => names.map((filename) => ({filename}));
// Evaluates a pull request that changes the given files, with the given
// recorded starts ({path: Date}).
const ev = (names, starts, now, truncated = false) => evaluate({
  files: files(...names),
  truncated,
  starts: new Map(Object.entries(starts || {})),
  now,
});
const record = (path, date) =>
    `<!-- comment-period-start:${path}=${date.toISOString()} -->`;

test('no governance document: success at once', () => {
  const r = ev(['README.md'], null, at(0));
  assert.equal(r.state, 'success');
  assert.equal(r.description, 'No governance document changes.');
  assert.deepEqual(r.rules, []);
  assert.deepEqual(r.periods, []);
});

test('charter change first seen: its comment period starts now', () => {
  const r = ev(['GOVERNANCE.md'], null, at(3));
  assert.equal(r.state, 'pending');
  assert.deepEqual(
      r.periods, [{path: 'GOVERNANCE.md', start: at(3), end: at(10)}]);
  assert.equal(r.description, 'Comment period ends 2026-12-11 10:00 UTC.');
});

test('charter change: pending until seven days after the recorded start',
     () => {
       const starts = {'GOVERNANCE.md': at(2)};
       assert.equal(ev(['GOVERNANCE.md'], starts, at(8.99)).state, 'pending');
       const r = ev(['GOVERNANCE.md'], starts, at(9));
       assert.equal(r.state, 'success');
       assert.equal(
           r.description,
           'Comment period is over. The maintainers record the vote.');
       assert.deepEqual(r.periods[0].start, at(2));
     });

test('code of conduct change holds like the charter', () => {
  assert.equal(ev(['CODE_OF_CONDUCT.md'], null, at(1)).state, 'pending');
});

test('each document has its own comment period', () => {
  // The code of conduct was changed first; a charter change added a week
  // later does not inherit its start.
  const r = ev(
      ['CODE_OF_CONDUCT.md', 'GOVERNANCE.md'], {'CODE_OF_CONDUCT.md': at(0)},
      at(8));
  assert.equal(r.state, 'pending');
  assert.deepEqual(r.periods.map((p) => [p.path, p.start]), [
    ['GOVERNANCE.md', at(8)],
    ['CODE_OF_CONDUCT.md', at(0)],
  ]);
  assert.equal(r.description, 'Comment period ends 2026-12-16 10:00 UTC.');
});

test('a document swapped for another starts a new comment period', () => {
  const r = ev(['GOVERNANCE.md'], {'CODE_OF_CONDUCT.md': at(0)}, at(8));
  assert.equal(r.state, 'pending');
  assert.deepEqual(r.periods.map((p) => p.path), ['GOVERNANCE.md']);
});

test('roadmap change: no comment period', () => {
  const r = ev(['ROADMAP.md'], {'ROADMAP.md': at(0)}, at(1));
  assert.equal(r.state, 'success');
  assert.equal(
      r.description,
      'No comment period. A vote is needed if priorities change.');
  assert.equal(r.rules.length, 1);
  assert.deepEqual(r.periods, []);
});

test('rename away from a governance document counts', () => {
  const r = evaluate({
    files: [{filename: 'old/GOVERNANCE.md', previous_filename: 'GOVERNANCE.md'}],
    truncated: false,
    starts: new Map(),
    now: at(1),
  });
  assert.equal(r.state, 'pending');
});

test('a file in a subdirectory with the same name does not count', () => {
  const r = ev(['docs/GOVERNANCE.md'], null, at(0));
  assert.equal(r.state, 'success');
  assert.deepEqual(r.rules, []);
});

test('comment: the vote and the comment period of each document', () => {
  const body = commentBody(ev(['ROADMAP.md', 'GOVERNANCE.md'], null, at(3)));
  assert.match(
      body, /`ROADMAP.md`: if it changes roadmap priorities, a simple[^\n]*\.\n/);
  assert.match(
      body,
      /`GOVERNANCE.md`: a two-thirds vote [^\n]*, after a comment period from 2026-12-04 10:00 UTC to 2026-12-11 10:00 UTC\./);
  assert.match(body, /Unless time is of the essence, the change should be/);
  assert.match(body, /does not start the comment period again/);
  assert.ok(body.includes(record('GOVERNANCE.md', at(3))));
  assert.doesNotMatch(body, /comment-period-start:ROADMAP/);
  assert.ok(body.includes(`${CHARTER_URL}#voting`));
});

test('roadmap-only comment has no comment period and no record', () => {
  const body = commentBody(ev(['ROADMAP.md'], null, at(0)));
  assert.doesNotMatch(body, /comment period/i);
  assert.doesNotMatch(body, /comment-period-start/);
});

test('truncated file list fails and keeps the recorded starts', () => {
  const r = ev(['README.md'], {'GOVERNANCE.md': at(1)}, at(2), true);
  assert.equal(r.state, 'failure');
  assert.deepEqual(r.periods.map((p) => [p.path, p.start]),
                   [['GOVERNANCE.md', at(1)]]);
});

test('status descriptions fit the 140 character limit', () => {
  for (const name of ['README.md', 'GOVERNANCE.md', 'ROADMAP.md']) {
    for (const truncated of [false, true]) {
      for (const d of [0, 8]) {
        const r = ev([name], null, at(d), truncated);
        assert.ok(r.description.length <= 140);
      }
    }
  }
});

// A fake of the parts of the GitHub client that run() uses. prs, files and
// comments are keyed by pull request number, and statuses by commit. If
// prsLater has an entry for a pull request, the second pulls.get of it
// returns that entry, as if the pull request changed during the evaluation.
function fakeGitHub(
    {prs, prsLater = {}, files = {}, comments = {}, statuses = {}, fail = []}) {
  const calls = [];
  const gets = {};
  const write = (name) => async (args) => {
    calls.push([name, args]);
  };
  const rest = {
    pulls: {
      get: async ({pull_number}) => {
        gets[pull_number] = (gets[pull_number] || 0) + 1;
        const later = gets[pull_number] > 1 && prsLater[pull_number];
        return {data: later || prs[pull_number]};
      },
      listFiles: 'listFiles',
      list: 'list',
    },
    issues: {
      listComments: 'listComments',
      createComment: write('createComment'),
      updateComment: write('updateComment'),
    },
    repos: {
      get: async () => ({data: {default_branch: 'main'}}),
      getCombinedStatusForRef: async ({ref}) =>
          ({data: {statuses: statuses[ref] || []}}),
      createCommitStatus: write('createCommitStatus'),
    },
  };
  const pages = {
    listFiles: ({pull_number}) => {
      if (fail.includes(pull_number)) {
        throw new Error('server error');
      }
      return files[pull_number] || [];
    },
    list: (args) => {
      calls.push(['list', args]);
      return Object.values(prs).filter((p) => p.base.ref === args.base);
    },
    listComments: ({issue_number}) => comments[issue_number] || [],
  };
  return {
    calls,
    named: (name) => calls.filter(([n]) => n === name).map(([, a]) => a),
    writes: () => calls.map(([n]) => n).filter((n) => n !== 'list'),
    github: {rest, paginate: async (method, args) => pages[method](args)},
  };
}

const pr = (number, changed = 1, base = 'main') => ({
  number,
  head: {sha: `sha${number}`},
  base: {ref: base, sha: 'base'},
  changed_files: changed,
});
const context = (number) => ({
  repo: {owner: 'gvisor', repo: 'community'},
  payload: number ? {pull_request: {number}} : {},
});
function fakeCore() {
  const core = {errors: [], failed: null};
  core.info = () => {};
  core.error = (m) => core.errors.push(m);
  core.setFailed = (m) => {
    core.failed = m;
  };
  return core;
}
const bot = (id, body) => ({id, user: {login: 'github-actions[bot]'}, body});

test('run: first detection comments before it sets a pending status',
     async () => {
       const f = fakeGitHub({prs: {1: pr(1)}, files: {1: files('GOVERNANCE.md')}});
       await run(
           {github: f.github, context: context(1), core: fakeCore(), now: at(1)});
       assert.deepEqual(f.writes(), ['createComment', 'createCommitStatus']);
       const [comment] = f.named('createComment');
       assert.equal(comment.issue_number, 1);
       assert.ok(comment.body.startsWith(MARKER));
       assert.ok(comment.body.includes(record('GOVERNANCE.md', at(1))));
       const [status] = f.named('createCommitStatus');
       assert.equal(status.context, CONTEXT);
       assert.equal(status.state, 'pending');
       assert.equal(status.sha, 'sha1');
       assert.equal(status.target_url, `${CHARTER_URL}#voting`);
     });

test('run: a charter change pushed to an old pull request is held',
     async () => {
       // The pull request was opened long before the change; only the time
       // the run sees the change counts.
       const old = {...pr(1), created_at: at(-30).toISOString()};
       const f = fakeGitHub({prs: {1: old}, files: {1: files('GOVERNANCE.md')}});
       await run(
           {github: f.github, context: context(1), core: fakeCore(), now: at(10)});
       assert.equal(f.named('createCommitStatus')[0].state, 'pending');
     });

test('run: without a fixed time, the start is the time of the run',
     async () => {
       const f = fakeGitHub({prs: {1: pr(1)}, files: {1: files('GOVERNANCE.md')}});
       const before = Date.now();
       await run({github: f.github, context: context(1), core: fakeCore()});
       const after = Date.now();
       const match = /comment-period-start:GOVERNANCE.md=(\S+) -->/.exec(
           f.named('createComment')[0].body);
       const start = Date.parse(match[1]);
       assert.ok(before <= start && start <= after);
       assert.equal(f.named('createCommitStatus')[0].state, 'pending');
     });

test('run: a pull request to another branch gets no status and no comment',
     async () => {
       const f = fakeGitHub({
         prs: {1: pr(1, 1, 'gov-draft')},
         files: {1: files('README.md')},
       });
       await run(
           {github: f.github, context: context(1), core: fakeCore(), now: at(1)});
       assert.deepEqual(f.writes(), []);
     });

test('run: nothing is written if the pull request changed during the reads',
     async () => {
       for (const later of [
              {...pr(1), head: {sha: 'newer'}},
              {...pr(1), base: {ref: 'main', sha: 'newer'}},
              {...pr(1), base: {ref: 'other', sha: 'base'}},
            ]) {
         const f = fakeGitHub({
           prs: {1: pr(1)},
           prsLater: {1: later},
           files: {1: files('README.md')},
           comments: {
             1: [bot(5, commentBody(
                     ev(['GOVERNANCE.md'], {'GOVERNANCE.md': at(0)}, at(1))))],
           },
         });
         await run(
             {github: f.github, context: context(1), core: fakeCore(),
              now: at(1)});
         assert.deepEqual(f.writes(), []);
       }
     });

test('run: the recorded start ends the hold; an equal comment is kept',
     async () => {
       const result = ev(['GOVERNANCE.md'], {'GOVERNANCE.md': at(1)}, at(8));
       const f = fakeGitHub({
         prs: {1: pr(1)},
         files: {1: files('GOVERNANCE.md')},
         comments: {1: [bot(5, commentBody(result))]},
       });
       await run(
           {github: f.github, context: context(1), core: fakeCore(), now: at(8)});
       assert.deepEqual(f.writes(), ['createCommitStatus']);
       assert.equal(f.named('createCommitStatus')[0].state, 'success');
     });

test('run: the comment is updated when a charter change is added', async () => {
  const roadmapOnly = commentBody(ev(['ROADMAP.md'], null, at(0)));
  const f = fakeGitHub({
    prs: {1: pr(1, 2)},
    files: {1: files('ROADMAP.md', 'GOVERNANCE.md')},
    comments: {1: [bot(5, roadmapOnly)]},
  });
  await run({github: f.github, context: context(1), core: fakeCore(), now: at(9)});
  assert.equal(f.named('createComment').length, 0);
  const [update] = f.named('updateComment');
  assert.equal(update.comment_id, 5);
  assert.match(update.body, /two-thirds/);
  assert.ok(update.body.includes(record('GOVERNANCE.md', at(9))));
  assert.equal(f.named('createCommitStatus')[0].state, 'pending');
});

test('run: a charter change swapped in for a code of conduct change is held',
     async () => {
       const coc = commentBody(
           ev(['CODE_OF_CONDUCT.md'], {'CODE_OF_CONDUCT.md': at(0)}, at(0)));
       const f = fakeGitHub({
         prs: {1: pr(1)},
         files: {1: files('GOVERNANCE.md')},
         comments: {1: [bot(5, coc)]},
       });
       await run(
           {github: f.github, context: context(1), core: fakeCore(), now: at(8)});
       const [update] = f.named('updateComment');
       assert.ok(update.body.includes(record('GOVERNANCE.md', at(8))));
       assert.doesNotMatch(update.body, /CODE_OF_CONDUCT/);
       assert.equal(f.named('createCommitStatus')[0].state, 'pending');
     });

test('run: the comment says so when governance changes are removed',
     async () => {
       const held =
           commentBody(ev(['GOVERNANCE.md'], {'GOVERNANCE.md': at(0)}, at(1)));
       const f = fakeGitHub({
         prs: {1: pr(1)},
         files: {1: files('README.md')},
         comments: {1: [bot(5, held)]},
       });
       await run(
           {github: f.github, context: context(1), core: fakeCore(), now: at(2)});
       const [update] = f.named('updateComment');
       assert.match(update.body, /no longer changes governance documents/);
       assert.doesNotMatch(update.body, /comment-period-start/);
       assert.equal(f.named('createCommitStatus')[0].state, 'success');
     });

test('run: a truncated file list fails closed and keeps the comment',
     async () => {
       const held =
           commentBody(ev(['GOVERNANCE.md'], {'GOVERNANCE.md': at(0)}, at(1)));
       const f = fakeGitHub({
         prs: {1: pr(1, 3001)},
         files: {1: files('README.md')},
         comments: {1: [bot(5, held)]},
       });
       await run(
           {github: f.github, context: context(1), core: fakeCore(), now: at(9)});
       assert.deepEqual(f.writes(), ['createCommitStatus']);
       assert.equal(f.named('createCommitStatus')[0].state, 'failure');
     });

test('run: only a bot comment with the marker counts, the first one wins',
     async () => {
       const f = fakeGitHub({
         prs: {1: pr(1)},
         files: {1: files('GOVERNANCE.md')},
         comments: {
           1: [
             {id: 1, user: {login: 'someone'},
              body: `${MARKER}\n${record('GOVERNANCE.md', at(-30))}`},
             {id: 2, user: null, body: MARKER},
             bot(3, 'another bot comment'),
             bot(4, `${MARKER}\n${record('GOVERNANCE.md', at(1))}`),
             bot(6, `${MARKER}\n${record('GOVERNANCE.md', at(-30))}`),
           ],
         },
       });
       await run(
           {github: f.github, context: context(1), core: fakeCore(), now: at(5)});
       assert.equal(f.named('createComment').length, 0);
       // Both comments of this script get the same body, with the start of
       // the first one.
       const updates = f.named('updateComment');
       assert.deepEqual(updates.map((u) => u.comment_id), [4, 6]);
       assert.equal(updates[0].body, updates[1].body);
       assert.ok(updates[0].body.includes(record('GOVERNANCE.md', at(1))));
       assert.equal(f.named('createCommitStatus')[0].state, 'pending');
     });

test('run: an invalid recorded start starts the comment period again',
     async () => {
       const f = fakeGitHub({
         prs: {1: pr(1)},
         files: {1: files('GOVERNANCE.md')},
         comments: {
           1: [bot(4, `${MARKER}\n<!-- comment-period-start:GOVERNANCE.md=garbage -->`)],
         },
       });
       await run(
           {github: f.github, context: context(1), core: fakeCore(), now: at(20)});
       assert.ok(f.named('updateComment')[0].body.includes(
           record('GOVERNANCE.md', at(20))));
       assert.equal(f.named('createCommitStatus')[0].state, 'pending');
     });

test('run: the first record of a document counts', async () => {
  const f = fakeGitHub({
    prs: {1: pr(1)},
    files: {1: files('GOVERNANCE.md')},
    comments: {
      1: [bot(4, [MARKER, record('GOVERNANCE.md', at(1)),
                  record('GOVERNANCE.md', at(-30))].join('\n'))],
    },
  });
  await run({github: f.github, context: context(1), core: fakeCore(), now: at(5)});
  const body = f.named('updateComment')[0].body;
  assert.ok(body.includes(record('GOVERNANCE.md', at(1))));
  assert.doesNotMatch(body, /2026-11-01/);
  assert.equal(f.named('createCommitStatus')[0].state, 'pending');
});

test('run: no comment and only a changed status for other pull requests',
     async () => {
       const description = 'No governance document changes.';
       const other = {context: 'ci', state: 'failure', description: 'x'};
       const cases = [
         [{state: 'success', description}, 0],
         [{state: 'error', description}, 1],
         [{state: 'success', description: 'old'}, 1],
       ];
       for (const [existing, writes] of cases) {
         const f = fakeGitHub({
           prs: {1: pr(1)},
           files: {1: files('README.md')},
           statuses: {sha1: [other, {context: CONTEXT, ...existing}]},
         });
         await run(
             {github: f.github, context: context(1), core: fakeCore(),
              now: at(0)});
         assert.deepEqual(f.writes(), Array(writes).fill('createCommitStatus'));
       }
     });

test('run: schedule evaluates each open pull request to main with its own data',
     async () => {
       const core = fakeCore();
       const held =
           commentBody(ev(['GOVERNANCE.md'], {'GOVERNANCE.md': at(0)}, at(1)));
       const f = fakeGitHub({
         prs: {1: pr(1), 2: pr(2), 3: pr(3, 1, 'gov-draft')},
         files: {
           1: files('GOVERNANCE.md'),
           2: files('GOVERNANCE.md'),
           3: files('README.md'),
         },
         comments: {1: [bot(5, held)]},
         statuses: {
           sha1: [{context: CONTEXT, state: 'pending',
                   description: 'Comment period ends 2026-12-08 10:00 UTC.'}],
         },
       });
       await run({github: f.github, context: context(null), core, now: at(8)});
       assert.equal(f.named('list')[0].base, 'main');
       assert.deepEqual(
           f.named('createCommitStatus').map((s) => [s.sha, s.state]),
           [['sha1', 'success'], ['sha2', 'pending']]);
       assert.deepEqual(
           f.named('createComment').map((c) => c.issue_number), [2]);
       assert.equal(core.failed, null);
       assert.deepEqual(core.errors, []);
     });

test('run: a failure for one pull request does not stop the others',
     async () => {
       const core = fakeCore();
       const f = fakeGitHub({
         prs: {1: pr(1), 2: pr(2)},
         files: {2: files('README.md')},
         fail: [1],
       });
       await run({github: f.github, context: context(null), core, now: at(0)});
       assert.deepEqual(
           f.named('createCommitStatus').map((s) => s.sha), ['sha2']);
       assert.equal(core.errors.length, 1);
       assert.match(core.failed, /#1/);
     });
