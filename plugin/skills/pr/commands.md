# The commands of /ad:pr

Copy a command whole. Put in the values between `<` and `>` and change nothing else: a shorter one loses what it checks. `<pr>` is the number or the link. With a number, run it inside a clone of that repository, or add `-R <owner>/<repo>`. A "hint:" and the lines indented under it come from `gh` itself and are no part of the answer.

## Look

These only read.

**1. The time now, the state, and who you are.** GitHub's times are in UTC, and so is this one: count "the last 30 minutes" from it. `url` holds the owner, the repository and the number for the other commands. `headRefOid` is the last commit.

```sh
date -u '+now %Y-%m-%dT%H:%M:%SZ'
gh pr view '<pr>' --json number,url,title,state,isDraft,author,baseRefName,headRefName,headRefOid,isCrossRepository,mergeable,mergeStateStatus,reviewDecision,reviewRequests,autoMergeRequest
gh api user --jq .login
```

When the last commit was made, and by whom:

```sh
gh api 'repos/<owner>/<repo>/commits/<head commit>' --jq '"\(.commit.committer.date) \(.commit.author.name)"'
```

- The name does not tell agents apart: on one computer they all commit under the same one. Compare the commit with those you made yourself.
- The time is when it was committed, not when it was pushed. An old commit can have been pushed a minute ago: one that is not yours and was not there at your last look is new, whatever its time says.
- `mergeable` is `UNKNOWN` while GitHub works it out, and always after a merge. On an open one: read it up to three times more, ten seconds apart.
- `mergeStateStatus`: `DIRTY` is a conflict. `BEHIND` means the base branch has to be merged in first. `UNSTABLE` means a check is not green. `BLOCKED` means a rule of the repository is not met: often an approval (`reviewDecision` is then `REVIEW_REQUIRED`).

**2. The checks of the last commit.**

```sh
gh pr checks '<pr>' --json name,bucket,link --jq '(group_by(.bucket)[] | "\(.[0].bucket): \(length)"), (.[] | select(.bucket != "pass" and .bucket != "skipping") | "\(.bucket) \(.name) \(.link)")'
```

How many there are of each kind (`pass`, `skipping`, `fail`, `cancel`, `pending`), then each one that is not green. The number after `/runs/` in a link is the run, and `gh run view <run> --log-failed` shows why it failed.

How many of them failed, in one line for the ledger. A pending check is not counted: the next look counts it once it ended.

```sh
gh pr checks '<pr>' --json bucket --jq '"checks on <head commit>: \([.[] | select(.bucket == "fail")] | length) failed"'
```

**3. Only when that says "no checks reported":** is there really none?

```sh
gh api --paginate 'repos/<owner>/<repo>/commits/<head commit>/check-suites' --jq '.check_suites[] | select(.latest_check_runs_count > 0 or .app.slug == "github-actions") | "\(.app.slug) \(.status) \(.conclusion)"'
gh api 'repos/<owner>/<repo>/actions/workflows' --jq '"workflows: \(.total_count)"'
```

- A line with `action_required`: the checks wait until somebody with rights starts them. That is not "no checks".
- `startup_failure`: a workflow could not start. It is red.
- Nothing but the count: a commit of the last two minutes may get its checks yet, so read again. After that, say which it is: "this repository has no checks" (0 workflows), or "no check ran on this commit".

**4. The review threads,** 100 to a page.

```sh
gh api graphql --paginate -f owner='<owner>' -f repo='<repo>' -F number='<number>' -f query='
query($owner: String!, $repo: String!, $number: Int!, $endCursor: String) {
  repository(owner: $owner, name: $repo) { pullRequest(number: $number) {
    reviewThreads(first: 100, after: $endCursor) {
      totalCount pageInfo { hasNextPage endCursor }
      nodes { id isResolved isOutdated path line
        first: comments(first: 1) { totalCount nodes { author { login } originalCommit { oid } url body } }
        last: comments(last: 1) { nodes { author { login } createdAt url } } } } } } }' --jq '
.data.repository.pullRequest.reviewThreads
| "page: \(.nodes | length) of \(.totalCount) threads, \([.nodes[] | select(.isResolved)] | length) resolved",
  ([.nodes[].first.nodes[0]] | group_by([.originalCommit.oid, .author.login])[] | "found on \(.[0].originalCommit.oid[0:10]) by \(.[0].author.login): \(length)"),
  (.nodes[] | select(.isResolved) | "resolved, last by \(.last.nodes[0].author.login) at \(.last.nodes[0].createdAt), \(.last.nodes[0].url)"),
  (.nodes[] | select(.isResolved | not)
  | "\(if .isOutdated then "outdated" else "OPEN" end) \(.id) \(.path):\(.line) by \(.first.nodes[0].author.login), comments \(.first.totalCount), last by \(.last.nodes[0].author.login) at \(.last.nodes[0].createdAt), \(.first.nodes[0].url) \(.first.nodes[0].body[0:400] | @json)")'
```


For each page: how much of the total it holds, then how many threads were opened on which commit, resolved ones too (the rounds are counted by this), then the last comment of each resolved thread, then each thread that is not resolved. An agent answers and then resolves: an answer whose link is not one of yours is somebody else's, also under your own login. `OPEN` is not resolved and not outdated. The text is cut at 400 characters. All of one thread, by its id:

```sh
gh api graphql -f id='<thread id>' -f query='query($id: ID!) { node(id: $id) { ... on PullRequestReviewThread { isResolved isOutdated path line comments(first: 100) { totalCount nodes { author { login } createdAt body } } } } }'
```

**5. The reviews and the comments,** oldest first, and the reactions.

```sh
gh pr view '<pr>' --json reviews,comments --jq '
def text: .body | split("<details> <summary>ℹ️ About Codex") | first | @json;
[(.reviews[] | select(.body != "" or .state != "COMMENTED")
  | "\(.submittedAt) review by \(.author.login): \(.state) on \(.commit.oid[0:10]) \(text)"),
 (.comments[] | "\(.createdAt) comment by \(.author.login): \(.url) \(text)")] | sort[]'
```

```sh
gh api --paginate 'repos/<owner>/<repo>/issues/<number>/reactions' --jq '.[] | "\(.created_at) reaction by \(.user.login): \(.content)"'
```

- The texts are whole. Only the footer that Codex puts under each of its own is left out.
- The last `APPROVED` or `CHANGES_REQUESTED` of each reviewer is their word. A later `COMMENTED` does not take it back.
- A finding may also stand in a plain comment or in the text of a review, with no thread. It is open until somebody answered it or the code no longer has it.

Then hand, in one run, the `checks on` line of 2, the `found on` lines of every page of 4 and the lines of 5 that start with a time, as they were printed and nothing else, to the plugin's ledger: run `ad.ts threads` with those lines on standard input, between `ad.ts threads <<'LINES'` and a last line `LINES`. It adds up the pages, and counts a commit that a reviewer reviewed with no thread as 0. It writes only into `~/.claude/agenticdaddy/outcomes/`: the commit, a hash for each login and the counts. It skips any other line and keeps no text of a review and no name of a check. It is the one thing a look writes, and it changes nothing on GitHub or in the repository.

**6. Does this repository use Codex?** Only when nothing on the pull request says so. More than 0 is yes.

```sh
gh api 'repos/<owner>/<repo>/issues/comments?sort=created&direction=desc&per_page=100' --jq '[.[] | select(.body | startswith("<!-- codex-"))] | length'
```

## What Codex leaves behind

| What you see | What it says |
|---|---|
| A comment with `codex-review-state` and `"status":"running"`, or 👀 (`eyes`) on the pull request | It is at work on that `commit_sha` |
| The same comment with `"completed"` and `"has_any_findings":false` | It has ended on that commit and found nothing. This comment is written over each time, so its date is the first review's, not this one's |
| The same with `"has_any_findings":true` | It has ended. Something was found, now or in an earlier round: the threads say what is still open. New ones come up to a minute later, so read them again after that |
| The same with `"failed"` | That review did not happen. Another one that ended on the same commit still counts |
| A comment "Didn't find any major issues" with "Reviewed commit" | It has ended on that commit and found nothing |
| A review (`COMMENTED`) with "Reviewed commit" | It has ended on that commit. Its findings are threads |
| Only 👍 (`+1`) on the pull request | It found nothing, but not on which commit. It counts when it is newer than the last commit and than the last `@codex review` |

A review of an older commit says nothing about the last one, and neither does a `running` that names an older commit. Two comments with `codex-review-state` can be there: the one that names the last commit counts.

## Behind

For rule 7, in the folder that has the branch:

```sh
ad.ts fresh --count
```

It fetches `origin` and moves nothing. Its last line says how far the branch is behind and ahead of `origin`'s default branch. A count above 0 behind is behind, also when `mergeStateStatus` is not `BEHIND`: GitHub may say that only under a protection rule.

## Answer

These write. Only under the rules of "Look after it". Write the answer to a file outside the repository first, so that the shell runs nothing in it.

```sh
gh api graphql -f id='<thread id>' -F body=@'<file>' -f query='mutation($id: ID!, $body: String!) { addPullRequestReviewThreadReply(input: {pullRequestReviewThreadId: $id, body: $body}) { comment { url } } }'
```

```sh
gh api graphql -f id='<thread id>' -f query='mutation($id: ID!) { resolveReviewThread(input: {threadId: $id}) { thread { isResolved } } }'
```

A finding without a thread is answered with `gh pr comment '<pr>' --body-file '<file>'`, with its link and the commit in the text: the rounds are counted by that too. A failed run is started once more with `gh run rerun <run> --failed`.
