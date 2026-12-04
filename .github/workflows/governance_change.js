// Sets the commit status "governance/comment-period" on the head commit of
// each open pull request to the default branch, and keeps one comment on each
// such pull request that changes a governance document, which states the vote
// that the change needs. Pull requests to other branches get no status and no
// comment: a status belongs to a commit, so the status of a pull request to
// another branch would also show on a pull request to the default branch with
// the same head commit.
//
// The governance charter asks that, unless time is of the essence, a proposed
// amendment of the charter or of its supporting documents is circulated for
// comment for at least one week before the vote. Each such document that a
// pull request changes has a comment period of its own. It starts when the
// script first sees a change of that document in the pull request, not when
// the pull request was opened, and the script records that time in its
// comment. The status is pending until every comment period is over, and then
// successful. If a run sees that the pull request no longer changes a
// document, its record is removed, and its comment period starts again if the
// pull request changes it again. A revision of the change of a document does
// not start its comment period again; the maintainers judge whether a
// revision needs more time for comment. Pull requests that change no
// governance document get a successful status at once, so the status can be
// required.
//
// The status does not record the vote. The maintainers record it on the pull
// request. When time is of the essence, an administrator removes the status
// from the required checks of the ruleset of main for that merge; the ruleset
// has no bypass actors.
//
// The status protects against mistakes and against outside contributors, not
// against accounts with write access: such an account can set the status
// from a workflow of its own pull request, and can edit the comment that
// records the starts of the comment periods.
//
// GitHub disables the scheduled workflows of a public repository after 60
// days without activity. Then a status stays pending after its comment period
// is over. Enable the workflow again, and run it by hand.

const CONTEXT = 'governance/comment-period';

// Hidden marker of the comment of this script.
const MARKER = '<!-- governance-change -->';

// Hidden record of the start of the comment period of one document in the
// comment.
const PERIOD_START = /<!-- comment-period-start:(\S+?)=(\S+) -->/g;

// The governance charter. It is in gvisor/gvisor until it moves to this
// repository; change this URL, and the URLs in annual_review.yml, then.
const CHARTER_URL = 'https://github.com/gvisor/gvisor/blob/master/GOVERNANCE.md';

const DAY_MS = 24 * 60 * 60 * 1000;

const CHARTER_VOTE =
    'a two-thirds vote of the maintainers, subject to org-balanced voting';

// The governance documents of this repository, the vote that a change to each
// needs, and the minimum number of days of its comment period before the
// vote. The charter does not define its "supporting documents"; the Code of
// Conduct is treated as one. The roadmap is not: the charter puts roadmap
// prioritization under org-balanced voting with a simple majority, and not
// every edit of the roadmap changes priorities. Other documents, such as the
// maintainer manual, need no vote; add them here if the maintainers decide
// that they are supporting documents of the charter.
const RULES = [
  {path: 'GOVERNANCE.md', vote: CHARTER_VOTE, periodDays: 7},
  {path: 'CODE_OF_CONDUCT.md', vote: CHARTER_VOTE, periodDays: 7},
  {
    path: 'ROADMAP.md',
    vote: 'if it changes roadmap priorities, a simple majority of the ' +
        'maintainers, subject to org-balanced voting',
    periodDays: 0,
  },
];

/**
 * Formats a date as "YYYY-MM-DD HH:MM UTC".
 *
 * @param {!Date} date
 * @return {string}
 */
function formatDate(date) {
  return date.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
}

/**
 * Returns the rules of the governance documents that a pull request changes.
 * A renamed file counts under its old and its new name.
 *
 * @param {!Array<!Object>} files - The files of the pull request, as the
 *     "list pull request files" API returns them.
 * @return {!Array<!Object>} The matching entries of RULES.
 */
function matchingRules(files) {
  const changed = new Set();
  for (const file of files) {
    changed.add(file.filename);
    if (file.previous_filename) {
      changed.add(file.previous_filename);
    }
  }
  return RULES.filter((rule) => changed.has(rule.path));
}

/**
 * Evaluates a pull request.
 *
 * @param {{files: !Array<!Object>, truncated: boolean,
 *     starts: !Map<string, !Date>, now: !Date}} input - The files of the pull
 *     request; whether the list of files is incomplete; the recorded start of
 *     the comment period of each document; and the current time.
 * @return {{rules: !Array<!Object>, periods: !Array<{path: string,
 *     start: !Date, end: ?Date}>, state: string, description: string}} The
 *     status to set, and the comment periods of the documents that have one.
 */
function evaluate({files, truncated, starts, now}) {
  if (truncated) {
    // A governance document can be among the files that the API does not
    // return. Keep the recorded starts, and set no successful status.
    return {
      rules: [],
      periods: [...starts].map(([path, start]) => ({path, start, end: null})),
      state: 'failure',
      description: 'Too many files to check for governance document changes.',
    };
  }
  const rules = matchingRules(files);
  const periods =
      rules.filter((rule) => rule.periodDays > 0).map((rule) => {
        const start = starts.get(rule.path) || now;
        return {
          path: rule.path,
          start,
          end: new Date(start.getTime() + rule.periodDays * DAY_MS),
        };
      });
  if (periods.length === 0) {
    return {
      rules,
      periods,
      state: 'success',
      description: rules.length === 0 ?
          'No governance document changes.' :
          'No comment period. A vote is needed if priorities change.',
    };
  }
  const end = new Date(Math.max(...periods.map((p) => p.end.getTime())));
  if (now < end) {
    return {
      rules,
      periods,
      state: 'pending',
      description: `Comment period ends ${formatDate(end)}.`,
    };
  }
  return {
    rules,
    periods,
    state: 'success',
    description: 'Comment period is over. The maintainers record the vote.',
  };
}

/**
 * Returns the comment for a pull request. It depends only on the result of
 * evaluate, and not on the current time, so it changes only when the vote or
 * a comment period changes.
 *
 * @param {{rules: !Array<!Object>, periods: !Array<!Object>}} result - The
 *     result of evaluate for a pull request whose list of files is complete.
 * @return {string}
 */
function commentBody(result) {
  const lines = [MARKER];
  for (const period of result.periods) {
    lines.push(
        `<!-- comment-period-start:${period.path}=` +
        `${period.start.toISOString()} -->`);
  }
  if (result.rules.length === 0) {
    lines.push('This pull request no longer changes governance documents.');
    return lines.join('\n');
  }
  lines.push(
      `This pull request changes governance documents. Under the ` +
          `[governance charter](${CHARTER_URL}#voting), it needs:`,
      '');
  for (const rule of result.rules) {
    const period = result.periods.find((p) => p.path === rule.path);
    lines.push(
        `- \`${rule.path}\`: ${rule.vote}` +
        (period ?
             `, after a comment period from ${formatDate(period.start)} to ` +
                 `${formatDate(period.end)}.` :
             '.'));
  }
  lines.push('');
  if (result.periods.length > 0) {
    lines.push(
        `Unless time is of the essence, the change should be open for ` +
            `comment for at least one week before the vote. The comment ` +
            `period of a document starts when this pull request first ` +
            `changes it, and the \`${CONTEXT}\` status becomes successful ` +
            `when every comment period is over. A revision of the change ` +
            `does not start the comment period again. Maintainers: give ` +
            `more time for comment if a revision needs it.`,
        '');
  }
  lines.push(
      'Maintainers: record how each of you voted on this pull request, as ' +
      'the charter requires for org-balanced votes.');
  return lines.join('\n');
}

/**
 * Returns the recorded start of the comment period of each document in a
 * comment. Records that are not a valid time are left out.
 *
 * @param {?Object} comment
 * @return {!Map<string, !Date>}
 */
function recordedStarts(comment) {
  const starts = new Map();
  for (const [, path, value] of (comment ? comment.body : '')
           .matchAll(PERIOD_START)) {
    const time = Date.parse(value);
    if (!Number.isNaN(time) && !starts.has(path)) {
      starts.set(path, new Date(time));
    }
  }
  return starts;
}

/**
 * Updates the comment and the status of one pull request. The comment is
 * written first, so a failure between the two writes never leaves a
 * successful status without a recorded start of a comment period.
 */
async function updatePullRequest(
    {github, core, owner, repo, number, defaultBranch, now}) {
  const {data: pr} =
      await github.rest.pulls.get({owner, repo, pull_number: number});
  if (pr.base.ref !== defaultBranch) {
    core.info(`#${number}: skipped, its base is ${pr.base.ref}.`);
    return;
  }
  // The API returns at most 3000 files of a pull request.
  const files = await github.paginate(
      github.rest.pulls.listFiles,
      {owner, repo, pull_number: number, per_page: 100});
  const truncated = files.length < pr.changed_files;

  // The comments are in the order of creation. If two runs each created a
  // comment, the first one records the starts of the comment periods, and
  // both are kept up to date.
  const comments = await github.paginate(
      github.rest.issues.listComments,
      {owner, repo, issue_number: number, per_page: 100});
  const ours = comments.filter(
      (c) => c.user && c.user.login === 'github-actions[bot]' &&
          c.body.includes(MARKER));
  const comment = ours[0];

  // The reads are not atomic. If the pull request changed while they ran, the
  // files can belong to another commit than pr.head.sha. Write nothing; the
  // event of the change, or the next scheduled run, evaluates it again.
  const {data: again} =
      await github.rest.pulls.get({owner, repo, pull_number: number});
  if (again.head.sha !== pr.head.sha || again.base.ref !== pr.base.ref ||
      again.base.sha !== pr.base.sha) {
    core.info(`#${number}: skipped, it changed during the evaluation.`);
    return;
  }

  // The time is taken after the reads, so a comment period never starts
  // before the run saw the change.
  const result = evaluate({
    files,
    truncated,
    starts: recordedStarts(comment),
    now: now || new Date(),
  });

  // A truncated list cannot tell which vote is needed. Keep the comment.
  if (!truncated && (comment || result.rules.length > 0)) {
    const body = commentBody(result);
    if (!comment) {
      await github.rest.issues.createComment(
          {owner, repo, issue_number: number, body});
    }
    for (const c of ours) {
      if (c.body !== body) {
        await github.rest.issues.updateComment(
            {owner, repo, comment_id: c.id, body});
      }
    }
  }

  // GitHub accepts at most 1000 statuses of one context on a commit, and the
  // scheduled runs evaluate each open pull request again.
  const {data: combined} = await github.rest.repos.getCombinedStatusForRef(
      {owner, repo, ref: pr.head.sha, per_page: 100});
  const current = combined.statuses.find((s) => s.context === CONTEXT);
  if (!current || current.state !== result.state ||
      current.description !== result.description) {
    await github.rest.repos.createCommitStatus({
      owner,
      repo,
      sha: pr.head.sha,
      context: CONTEXT,
      state: result.state,
      description: result.description,
      target_url: `${CHARTER_URL}#voting`,
    });
  }
  core.info(`#${number}: ${result.state}: ${result.description}`);
}

/**
 * Entry point for actions/github-script. On a pull request event, evaluates
 * that pull request. Otherwise, evaluates all open pull requests to the
 * default branch. A failure for one pull request does not stop the others;
 * the run fails at the end.
 *
 * @param {{github: !Object, context: !Object, core: !Object,
 *     now: (!Date|undefined)}} args - now fixes the current time for tests;
 *     by default, the time is taken for each pull request.
 */
async function run({github, context, core, now}) {
  const {owner, repo} = context.repo;
  const {data: repository} = await github.rest.repos.get({owner, repo});
  const defaultBranch = repository.default_branch;
  const numbers = context.payload.pull_request ?
      [context.payload.pull_request.number] :
      (await github.paginate(
           github.rest.pulls.list,
           {owner, repo, state: 'open', base: defaultBranch, per_page: 100}))
          .map((pr) => pr.number);
  const failed = [];
  for (const number of numbers) {
    try {
      await updatePullRequest(
          {github, core, owner, repo, number, defaultBranch, now});
    } catch (error) {
      core.error(`#${number}: ${error.message}`);
      failed.push(number);
    }
  }
  if (failed.length > 0) {
    core.setFailed(
        `Cannot update pull requests ${failed.map((n) => `#${n}`).join(', ')}.`);
  }
}

module.exports = run;
module.exports.CONTEXT = CONTEXT;
module.exports.MARKER = MARKER;
module.exports.CHARTER_URL = CHARTER_URL;
module.exports.evaluate = evaluate;
module.exports.commentBody = commentBody;
