// Tests for the masker, the transcript reader and the record format (plan T7, T8, T9), part 2:
// from fitting a long stretch on. Moved out of libs.test.ts, whole, to keep each file under 800 lines.
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { mask, maskCommand } from "../hooks/lib/mask.ts";
import { buildRecord, parseRecord } from "../hooks/lib/record.ts";
import { parts, words } from "../hooks/lib/shell.ts";
import { readTranscript, readFrom, digest } from "../hooks/lib/transcript.ts";
import { must, tmp, write } from "./helpers.ts";
import {
  FIELDS,
  NOTHING_LEFT_OUT,
  TOKENS,
  call,
  result,
  texts,
  userLine,
} from "./libs-data.ts";

// --- the digest: fitting a long stretch (point 6) ---

const noise = (n: number, seed: string): string =>
  Array.from({ length: n }, (_, i) => `${seed}${i} `)
    .join("")
    .slice(0, n);

// Catches: one long file read taking the whole digest, so that nothing else of the session is read.
test("a stretch over the cap keeps every prompt whole and cuts tool results, keeping the start and the end of each", () => {
  const records = Array.from({ length: 10 }, (_, i) => [
    JSON.parse(userLine(`prompt ${i} ${"p".repeat(500)}`)),
    call(`t${i}`, "Read", { file_path: `f${i}.txt` }),
    result(`t${i}`, `START${i} ${noise(20_000, "r")} END${i}`),
  ]).flat();
  const d = digest(records);
  assert.ok(d.text.length <= 50_000, `${d.text.length}`);
  for (let i = 0; i < 10; i += 1) {
    assert.ok(
      d.text.includes(`USER: prompt ${i} ${"p".repeat(500)}\n`),
      `prompt ${i}`
    );
    assert.ok(
      d.text.includes(`START${i} `) && d.text.includes(` END${i}\n`),
      `result ${i}`
    );
  }
  assert.match(d.text, /\[… [\d,]+ characters left out …\]/u);
  assert.equal(d.leftOut.step > 0, true);
  assert.equal(d.leftOut.fields, 10);
  assert.equal(d.leftOut.entries, 0);
  assert.ok(d.leftOut.characters > 140_000, `${d.leftOut.characters}`);
});

test("a stretch that is still over the cap at the last step loses its oldest entries, whole, and says how many", () => {
  const records = Array.from({ length: 70 }, (_, i) =>
    JSON.parse(userLine(`${String(i).padStart(2, "0")} ${"x".repeat(1990)}`))
  );
  // 70 prompts of 2,000 characters: none can be cut shorter than that
  const d = digest(records);
  // twenty-five entries of 2,000 characters
  assert.equal(d.text.length, 50_000);
  // an entry is kept whole or not at all
  assert.ok(d.text.startsWith("USER: 45 "), d.text.slice(0, 12));
  assert.ok(d.text.endsWith(`USER: 69 ${"x".repeat(1990)}\n`));
  // the count is of the stretch, not of what was kept
  assert.equal(d.prompts, 70);
  assert.equal(d.leftOut.entries, 45);
  assert.equal(d.leftOut.step, 4);
});

test("the cap is a setting: a larger one keeps a stretch whole that the default would cut", () => {
  const records = [
    call("a", "Read", { file_path: "f" }),
    result("a", noise(100_000, "r")),
  ];
  assert.equal(digest(records).leftOut.step > 0, true);
  const d = digest(records, { total: 180_000 });
  assert.deepEqual(d.leftOut, NOTHING_LEFT_OUT);
  assert.ok(d.text.length > 100_000);
});

// --- phase 5: four more shapes for the masker (plan T2) ---
// Every value below is made up. Each test names one direction: a secret that must go, or
// ordinary text that must stay as it is.

// Catches: a password or key typed as an assignment, written into a learned skill.
test("masks the value of a NAME=value or NAME: value whose name says it is a secret, and keeps the name", () => {
  const cases = [
    ["DB_PASSWORD=hunter2-Winter", "DB_PASSWORD=[masked]"],
    [
      "export AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMIK7MDENGbPxRfiCYEXAMPLEKEY",
      "export AWS_SECRET_ACCESS_KEY=[masked]",
    ],
    ["STRIPE_API_KEY=rk_live_51Habc &&", "STRIPE_API_KEY=[masked] &&"],
    ["MYSQL_PASSWD=Tr0ub4dor", "MYSQL_PASSWD=[masked]"],
    [
      "client_secret: 8f14e45fceea167a5a36dedd4bea2543",
      "client_secret: [masked]",
    ],
    ['"password": "correct horse battery"', '"password": "[masked]"'],
    ["API_KEY = 'abcdefghijkl'", "API_KEY = '[masked]'"],
    [
      'curl -H "X-Auth-Token: 9a8b7c6d5e4f"',
      'curl -H "X-Auth-Token: [masked]"',
    ],
    ['PASSWORD="p@ss word"', 'PASSWORD="[masked]"'],
    ['-H "X-API-Key: 9a8b7c6d5e4f"', '-H "X-API-Key: [masked]"'],
    ["api-key=Zx81-qwerty", "api-key=[masked]"],
  ];
  for (const [text, masked] of cases) {
    assert.equal(mask(text), masked, text);
  }
});

// Catches: records and digests made unreadable, so nobody trusts the masker's output.
test("leaves ordinary assignments, code and prose about secrets unchanged", () => {
  const same = [
    "TOKEN_COUNT=42",
    "TOKEN_COUNT=5",
    "max_tokens: 4096",
    "MAX_TOKENS=100000 and TOKEN_LIMIT=2.5",
    "the password field is required",
    "Set the password: it must be long.",
    "A note on tokens: remember to rotate them.",
    "tokenizer=sentencepiece",
    "password: string;",
    "const token = getToken();",
    'token = response.json()["access"]',
    "PASSWORD=$DB_PASSWORD",
    // oxlint-disable-next-line no-template-curly-in-string -- shell text, not a placeholder
    "API_KEY=${API_KEY}",
    "api_key=<your key>",
    "secret: process.env.SECRET",
    "token_endpoint=https://auth.example.com/oauth/token",
    "SECRET_FILE=/run/secrets/db",
    "USE_TOKEN=true",
    "password=null",
    'if (!password) return "missing password";',
    '<input name="password" type="password">',
  ];
  for (const text of same) {
    assert.equal(mask(text), text, text);
  }
});

// Catches: a database password from a connection string typed into a command.
test("masks the password in a URL and keeps the user and the host", () => {
  assert.equal(
    mask("psql postgres://app:S3cr3t!pw@db.internal:5432/main"),
    "psql postgres://app:[masked]@db.internal:5432/main"
  );
  assert.equal(
    mask("redis://default:abc123@cache:6379"),
    "redis://default:[masked]@cache:6379"
  );
});

test("a URL with a user and no password, a port, or an @ in its path is not changed", () => {
  const same = [
    "ssh://git@github.com/owner/repo.git",
    "https://example.com:8080/path",
    "http://localhost:3000/@scope/pkg",
    "git@github.com:owner/repo.git",
    "mailto:someone@example.com",
  ];
  for (const text of same) {
    assert.equal(mask(text), text, text);
  }
});

test("masks what follows Bearer in a header and keeps the word", () => {
  assert.equal(
    mask("Authorization: Bearer mF_9.B5f-4.1JqM9xYz77"),
    "Authorization: Bearer [masked]"
  );
  assert.equal(
    mask('-H "authorization: bearer 0a1b2c3d4e5f6a7b8c9d"'),
    '-H "authorization: bearer [masked]"'
  );
});

test("the word Bearer in a sentence is not changed", () => {
  const same = [
    "The Bearer scheme is the usual one.",
    "a bearer token goes in the Authorization header",
    "Bearer authentication failed",
    "use bearer tokens, not basic auth",
    "the bearer of bad news",
  ];
  for (const text of same) {
    assert.equal(mask(text), text, text);
  }
});

test("masks a private key block from its BEGIN line to its END line", () => {
  const key =
    "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAE\nbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZWQy\n-----END OPENSSH PRIVATE KEY-----";
  assert.equal(mask(`key:\n${key}\ndone`), "key:\n[masked]\ndone");
  assert.equal(
    mask(
      "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n-----END PRIVATE KEY-----"
    ),
    "[masked]"
  );
});

// A prompt is cut at 2,000 characters, so a pasted key can lose its END line.
test("a private key block with no END line is masked through its last line of key text, and what follows stays", () => {
  assert.equal(
    mask(
      "-----BEGIN RSA PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\nBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj\n\nthen run the deploy"
    ),
    "[masked]\n\nthen run the deploy"
  );
});

test("a public key and a certificate are not changed, and neither is a sentence that names the BEGIN line", () => {
  const same = [
    "-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE\n-----END PUBLIC KEY-----",
    "-----BEGIN CERTIFICATE-----\nMIIDdzCCAl+gAwIBAgIEAgAAuTANBgkq\n-----END CERTIFICATE-----",
  ];
  for (const text of same) {
    assert.equal(mask(text), text, text);
  }
  assert.equal(
    mask("grep for -----BEGIN RSA PRIVATE KEY----- in the repo first"),
    "grep for [masked] in the repo first"
  );
});

test("masking twice changes nothing more, and a token shape inside an assignment is masked once", () => {
  const once = mask(
    `GITHUB_TOKEN=${TOKENS[1]} DB_PASSWORD=hunter2-Winter postgres://u:pw12345@h/db`
  );
  assert.equal(
    once,
    "GITHUB_TOKEN=[masked] DB_PASSWORD=[masked] postgres://u:[masked]@h/db"
  );
  assert.equal(mask(once), once);
});

// The records use the same masker (plan T2, review focus).
test("a record built with the new masker still has every heading and every header field", () => {
  const text = buildRecord({
    ...FIELDS,
    summary: "Set DB_PASSWORD=hunter2-Winter then go",
    lastMessage: "The token: see the vault. password: string",
  });
  const record = must(parseRecord(text), "a record");
  assert.deepEqual(Object.keys(record.sections), [
    "Summary",
    "Notes",
    "Rulings",
    "Last message",
    "Open questions",
    "Changed files",
    "Checks",
    "Verbs typed",
    "Learned skills used",
    "Learned skills written",
    "First prompt",
    "Prompts typed",
  ]);
  for (const key of Object.keys(FIELDS).filter((k) =>
    ["session", "kind", "project", "worktree", "branch"].includes(k)
  )) {
    assert.equal(record.header[key], String(FIELDS[key]), key);
  }
  assert.equal(record.sections.Summary, "Set DB_PASSWORD=[masked] then go");
  assert.equal(
    record.sections["Last message"],
    "The token: see the vault. password: string"
  );
});

// --- phase 5: the record's "Learned skills written" (plan T8) ---

// Catches: a search for a learned skill's name finding no session.
test("buildRecord prints the learned names it is given, and parseRecord returns the section", () => {
  const text = buildRecord({
    ...FIELDS,
    learned: [
      { name: "learned-date-in-utc", result: "new" },
      { name: "learned-jest-timers", result: "updated" },
    ],
  });
  assert.equal(
    must(parseRecord(text), "a record").sections["Learned skills written"],
    "- learned-date-in-utc (new)\n- learned-jest-timers (updated)"
  );
  assert.equal(
    must(parseRecord(buildRecord(FIELDS)), "a record").sections[
      "Learned skills written"
    ],
    "- none"
  );
  // the section before it is as it was
  assert.equal(
    must(parseRecord(text), "a record").sections["Learned skills used"],
    "- learned-foo (2)"
  );
});

// A transcript holds every request body: 1.5 MB for one short turn (plan, spike S4), so a long
// session's stretch is hundreds of megabytes. Catches: the whole stretch read as one string,
// which fails past 512 MB, and a line or a character split where two reads meet.
test("readFrom reads in pieces: a file many reads long comes out whole, with a character and a line across each join", () => {
  const lines = Array.from({ length: 40 }, (_, i) =>
    userLine(`line ${i} 🚀 ${"é".repeat(i)}`)
  );
  const file = write(
    path.join(tmp(), "t.jsonl"),
    `${lines.join("\n")}\n${userLine("half").slice(0, 30)}`
  );
  const whole = Buffer.byteLength(`${lines.join("\n")}\n`);
  for (const chunk of [7, 64, 100, 4096]) {
    const read = readFrom(file, 0, { chunk });
    assert.deepEqual(
      texts(read.records),
      lines.map((line) => JSON.parse(line).message.content),
      `chunk ${chunk}`
    );
    assert.equal(read.offset, whole, `chunk ${chunk}`);
  }
  const from = Buffer.byteLength(`${lines.slice(0, 10).join("\n")}\n`);
  assert.equal(texts(readFrom(file, from, { chunk: 64 }).records).length, 30);
});

// The records learning has no use for are the big ones: request bodies, attachments, file snapshots.
test("readFrom keeps only user, assistant and system records", () => {
  const file = write(
    path.join(tmp(), "t.jsonl"),
    `${[
      { type: "api-request-blob", blob: "x".repeat(5000) },
      { type: "attachment" },
      { type: "user", message: { content: "kept" } },
      { type: "assistant", message: { content: [] } },
      { type: "system", subtype: "compact_boundary" },
      "not json",
      7,
    ]
      .map((r) => (typeof r === "string" ? r : JSON.stringify(r)))
      .join("\n")}\n`
  );
  assert.deepEqual(
    readFrom(file, 0).records.map((r) => r.type),
    ["user", "assistant", "system"]
  );
});

// --- masked whole, then cut (review, round 2) ---
// A cut can take away the part the masker needs to see and leave the secret: a URL's
// password is known by the @ after it, an assigned value by its whole length.

const dbUrl = (pad: number): string =>
  `${"x".repeat(pad)} postgres://dbuser:hunter2Winter@db.internal/main`;

// Catches: a password sent to the learning model because its field was cut just before the @.
// The cut keeps the start and the end of a field, so both edges are tried, at every step.
test("each field of the digest is masked before it is cut: a secret at either edge of a cut is not in the digest", () => {
  const secret = "postgres://dbuser:hunter2Winter@db.internal/main";
  for (const bulk of [8000, 2000, 500, 150]) {
    const head = Math.ceil(bulk * 0.6);
    const tail = bulk - head;
    const big = 80_000;
    for (const at of [head - 25, head - 5, big - tail - 30, big - tail - 10]) {
      const text = `${"a ".repeat(at / 2)}${secret}${" b".repeat((big - at - secret.length) / 2)}`;
      // Enough calls that the digest must come down to this step's length for a tool result.
      const records = Array.from({ length: 12 }, (_, i) => [
        call(`t${i}`, "Read", { file_path: "f" }),
        result(`t${i}`, text),
      ]).flat();
      const d = digest(records, { total: 12 * (bulk + 200) });
      assert.equal(d.text.includes("hunter2"), false, `bulk ${bulk}, at ${at}`);
    }
  }
});

test("a token that straddles the cut of a prompt is masked, not half kept", () => {
  // at the last step a prompt keeps its first 1,200 characters
  const prompt = `${"x".repeat(1195)} ${TOKENS[1]} and more ${"y".repeat(4000)}`;
  const d = digest(
    Array.from({ length: 40 }, () => JSON.parse(userLine(prompt)))
  );
  assert.equal(d.text.includes("ghp_"), false);
  assert.equal(d.text.includes("AbCdEf"), false);
});

const at = (limit: number): number =>
  limit - " postgres://dbuser:hunter2Winter".length;

// The session record has had the same order since phase 1: cut, then masked.
test("the record masks a prompt, a verb's arguments and the last message before it cuts them", () => {
  const text = buildRecord({
    ...FIELDS,
    prompts: [dbUrl(at(200))],
    verbs: [{ verb: "task", args: dbUrl(at(200)) }],
    lastMessage: dbUrl(at(1000)),
  });
  assert.equal(text.includes("hunter2Winter"), false);
  // the first prompt, the prompt list, the verb and the last message
  assert.equal(text.split("[masked]").length - 1, 4);
});

test("readTranscript masks a typed prompt before it cuts it to 200 characters", () => {
  const file = write(
    path.join(tmp(), "t.jsonl"),
    `${userLine(dbUrl(200 - " postgres://dbuser:hunter2Winter".length))}\n`
  );
  const prompt = must(readTranscript(file).prompts[0], "the prompt");
  assert.equal(prompt.includes("hunter2Winter"), false);
  assert.ok(
    prompt.endsWith(
      "postgres://dbuser:[masked]@db.internal/main".slice(
        0,
        200 - prompt.indexOf("postgres")
      )
    )
  );
  assert.equal(prompt.length, 200);
});

const queued = (attachment: Readonly<Record<string, unknown>>): string =>
  JSON.stringify({
    type: "attachment",
    timestamp: "2026-12-15T10:00:00.000Z",
    attachment: {
      type: "queued_command",
      commandMode: "prompt",
      ...attachment,
    },
  });

// --- learning by itself: a prompt typed while Claude works ---

// Claude Code stores it as an attachment and never as a user record. Catches: a correction
// typed in the middle of a turn that learning and the session record never see.
test("a prompt typed while Claude works is read as a prompt, and a task's or another agent's message is not", () => {
  const file = write(
    path.join(tmp(), "t.jsonl"),
    `${[
      JSON.stringify({ type: "user", message: { content: "Start." } }),
      queued({ prompt: [{ type: "text", text: "No, the other file." }] }),
      queued({ prompt: "And keep the old name." }),
      queued({
        prompt: "A message from an agent.",
        origin: { kind: "peer" },
        isMeta: true,
      }),
      queued({ prompt: "A task ended.", commandMode: "task-notification" }),
      JSON.stringify({
        type: "attachment",
        attachment: { type: "file", content: "x" },
      }),
    ].join("\n")}\n`
  );
  assert.deepEqual(readTranscript(file).prompts, [
    "Start.",
    "No, the other file.",
    "And keep the old name.",
  ]);
  const { records } = readFrom(file);
  assert.equal(
    digest(records).text,
    "USER: Start.\nUSER: No, the other file.\nUSER: And keep the old name.\n"
  );
});

// --- the command of a check (security faults, 19 December) ---
// Every value below is made up.

// Catches: a secret in a command that the masker for prose leaves, because prose has the same shape.
test("maskCommand hides the value of a variable, an option, a header and an address, and keeps the rest of the command", () => {
  const cases = [
    // a variable before the command
    ["API_TOKEN=abcdefgh npm test", "API_TOKEN=[masked] npm test"],
    ["api_token=correcthorse npm test", "api_token=[masked] npm test"],
    ["DB_PASSWORD=abc npm test", "DB_PASSWORD=[masked] npm test"],
    [
      "DB_PASS=correcthorse OPENAI_KEY=qwertyuiop npm test",
      "DB_PASS=[masked] OPENAI_KEY=[masked] npm test",
    ],
    ["PASSWORD=12345678 npm test", "PASSWORD=[masked] npm test"],
    ["SECRET=/abc+def/ghi= npm test", "SECRET=[masked] npm test"],
    ["SECRET=ab,cd1234 npm test", "SECRET=[masked] npm test"],
    ['SECRET=ab"cd ef"gh npm test', "SECRET=[masked] npm test"],
    ["SECRET='pa'\\''ss word' npm test", "SECRET=[masked] npm test"],
    ['SECRET="say \\"hi\\" now" npm test', "SECRET=[masked] npm test"],
    ["SECRET='$2b$10$abcdefgh' npm test", "SECRET=[masked] npm test"],
    [
      "PASSWORD='$ecret' npm test --token '$ecret'",
      "PASSWORD=[masked] npm test --token [masked]",
    ],
    ["SECRET=one\\ two npm test", "SECRET=[masked] npm test"],
    [
      "export API_TOKEN=abcdefgh; npm test",
      "export API_TOKEN=[masked]; npm test",
    ],
    ["API_TOKEN=abcdefgh&&npm test", "API_TOKEN=[masked]&&npm test"],
    [
      "docker run -e API_TOKEN=abcdefgh app npm test",
      "docker run -e API_TOKEN=[masked] app npm test",
    ],
    [
      "docker run --env=API_TOKEN=abcdefgh app npm test",
      "docker run --env=API_TOKEN=[masked] app npm test",
    ],
    ["env 'API_TOKEN=ab cd' npm test", "env 'API_TOKEN=[masked]' npm test"],
    [
      'curl -d "password=ab cd" localhost',
      'curl -d "password=[masked]" localhost',
    ],
    [
      "npm test --//registry.example.com/:_authToken=abcdefgh",
      "npm test --//registry.example.com/:_authToken=[masked]",
    ],
    // an option
    [
      "npm test -- --token correcthorse --watch",
      "npm test -- --token [masked] --watch",
    ],
    ["npm test --token=correcthorse", "npm test --token=[masked]"],
    [
      'npm test --token "correct horse" && npm run lint',
      "npm test --token [masked] && npm run lint",
    ],
    ["npm test --password='correct horse'", "npm test --password='[masked]'"],
    [
      "npm test --api-key \\\n  correcthorse \\\n  --ci",
      "npm test --api-key \\\n  [masked] \\\n  --ci",
    ],
    [
      "curl -u dev:correcthorse localhost && npm test",
      "curl -u dev:[masked] localhost && npm test",
    ],
    ["curl -u dev:'correct horse' localhost", "curl -u dev:[masked] localhost"],
    [
      'curl --user "dev:correct horse" localhost',
      'curl --user "dev:[masked]" localhost',
    ],
    // a header
    [
      'curl -H "Authorization: Bearer abcdefghijklmnopqrst" localhost',
      'curl -H "Authorization: Bearer [masked]" localhost',
    ],
    [
      "curl -H 'Authorization: Basic ZGV2OnB3' localhost",
      "curl -H 'Authorization: Basic [masked]' localhost",
    ],
    [
      "curl -H 'authorization: token abcdefgh' localhost",
      "curl -H 'authorization: token [masked]' localhost",
    ],
    [
      'curl -H "X-API-Key: abcdefgh" localhost',
      'curl -H "X-API-Key: [masked]" localhost',
    ],
    [
      "curl -H X-API-Key:abcdefgh localhost",
      "curl -H X-API-Key:[masked] localhost",
    ],
    [
      'curl -H"X-API-Key: abcdefgh" localhost',
      'curl -H"X-API-Key: [masked]" localhost',
    ],
    [
      'curl --header="Cookie: session=abc; b=c" localhost',
      'curl --header="Cookie: [masked]" localhost',
    ],
    // an address
    [
      "DATABASE_URL=postgres://app:correcthorse@db/main npm test",
      "DATABASE_URL=postgres://app:[masked]@db/main npm test",
    ],
    [
      "REDIS_URL=redis://:correcthorse@cache:6379 npm test",
      "REDIS_URL=redis://:[masked]@cache:6379 npm test",
    ],
    [
      'DATABASE_URL="postgres://app:p@ss@db/main" npm test',
      'DATABASE_URL="postgres://app:[masked]@db/main" npm test',
    ],
    [
      'npm test "http://localhost/?a=1&token=abcdefgh"',
      'npm test "http://localhost/?a=1&token=[masked]"',
    ],
    // a command inside a command
    [
      'sh -c "API_TOKEN=abcdefgh npm test" && echo "ok"',
      'sh -c "API_TOKEN=[masked] npm test" && echo "ok"',
    ],
    [
      "bash -c 'npm test --token correcthorse'",
      "bash -c 'npm test --token [masked]'",
    ],
    [
      'sh -c "curl -H \\"Authorization: Basic ZGV2OnB3\\" localhost && npm test"',
      'sh -c "curl -H \\"Authorization: Basic [masked]\\" localhost && npm test"',
    ],
    [
      'API_TOKEN="$(vault read --token correcthorse)" npm test',
      'API_TOKEN="$(vault read --token [masked])" npm test',
    ],
    [
      "ssh box 'cd app && API_TOKEN=abcdefgh npm test'",
      "ssh box 'cd app && API_TOKEN=[masked] npm test'",
    ],
    [
      'curl -d "{\\"password\\":\\"correcthorse\\"}" localhost',
      'curl -d "{\\"password\\":\\"[masked]\\"}" localhost',
    ],
    // a quote that never closes
    [
      "npm test # don't use --token correcthorse",
      "npm test # don't use --token [masked]",
    ],
    ['API_TOKEN="abcdefgh npm test', "API_TOKEN=[masked]"],
  ];
  for (const [command, masked] of cases) {
    assert.equal(maskCommand(command), masked, command);
    assert.equal(maskCommand(masked), masked, `twice: ${command}`);
  }
});

// Catches: a check nobody can read or run again, because the masker ate what is no secret.
test("maskCommand leaves a command without a secret unchanged", () => {
  const same = [
    "npm test",
    "cd plugin && node --test tests/mask-token.test.mjs 2>&1",
    "npm run token:test",
    'npx vitest run -t "token: refreshes after expiry"',
    'npx jest --testNamePattern "reads the password field" src/token',
    "npx vitest run --passWithNoTests src/a.test.ts",
    // oxlint-disable-next-line no-template-curly-in-string -- shell text, not a placeholder
    'API_TOKEN=$API_TOKEN npm test --token "$TOKEN" --password ${PASSWORD}',
    "API_TOKEN=$(gh auth token) npm test",
    'API_TOKEN="$(gh auth token)" npm test',
    "MAX_TOKENS=4096 USE_TOKEN=true npm test --max-tokens 100",
    "npm test --token-file ./token.txt --password-stdin < /run/pw",
    "API_TOKEN= npm test",
    'API_TOKEN="" npm test',
    "npm test --token --watch",
    "npm test --token\nnpm run lint",
    "npm test --token; npm run lint",
    "docker run -u 1000:1000 app npm test",
    "curl http://localhost:3000/@scope/pkg && npm test",
    'echo "it\'s fine" && npm test',
    "",
  ];
  for (const command of same) {
    assert.equal(maskCommand(command), command, command);
  }
});

// The hook runs after each Bash call, so a command made to be slow must not hold the session up.
test("maskCommand reads a very long command in under two seconds", () => {
  const started = Date.now();
  for (const piece of [
    "a.",
    "token",
    "token=",
    '"',
    "'",
    '\\"',
    "\"'",
    "--token ",
    "a=",
    "= ",
    "-",
    "$(",
    "://a:",
  ]) {
    maskCommand(piece.repeat(Math.ceil(10_000 / piece.length)));
  }
  assert.ok(Date.now() - started < 2000, `${Date.now() - started} ms`);
});

test("the digest and the record mask a secret that only the shape of the command gives away", () => {
  const bashCall = {
    type: "assistant",
    message: {
      content: [
        {
          type: "tool_use",
          id: "t1",
          name: "Bash",
          input: { command: "npm test --token correcthorse" },
        },
      ],
    },
  };
  assert.ok(
    digest([bashCall]).text.includes("TOOL: Bash npm test --token [masked]"),
    digest([bashCall]).text
  );
  const text = buildRecord({
    checks: [{ command: "npm test --token correcthorse", exit: 0 }],
  });
  assert.ok(text.includes("- `npm test --token [masked]` exit 0"), text);
});

// --- characters beyond U+FFFF (an emoji is two UTF-16 units) ---
// Since the port, most expressions of mask, shell and transcript have the u flag (D8 of the port
// spec): with it, a class such as [^\s] takes an emoji whole; without it, half of one. These
// tests hold what each one does with such a character today.

const UNICORN = "\u{1F984}";

// Catches: a value class that stops at, or a token that is not masked beside, an emoji.
test("mask hides a password, a token and a GitHub key that hold or touch a character beyond U+FFFF", () => {
  const github = `github_pat_${"b".repeat(22)}`;
  const out = mask(
    `PASSWORD=hunter${UNICORN}2secret and ghp_${"a".repeat(20)}${UNICORN} and ${github}${UNICORN}`
  );
  for (const secret of ["hunter", "2secret", "aaaaaaaaaa", "bbbbbbbbbb"]) {
    assert.ok(!out.includes(secret), `${secret} in ${out}`);
  }
  // the emoji beside a token is not part of it, and stays
  assert.equal(
    out,
    `PASSWORD=[masked] and [masked]${UNICORN} and [masked]${UNICORN}`
  );
  assert.equal(
    mask(`password: "${UNICORN.repeat(3)}abc"`),
    'password: "[masked]"'
  );
});

// Catches: a separator or a quote read inside an emoji, or an emoji cut in two between words.
test("parts and words keep a character beyond U+FFFF whole, in a word and in quotes", () => {
  assert.deepEqual(parts(`echo ${UNICORN} && git push "${UNICORN} x" | cat`), [
    { separator: "&&", text: `echo ${UNICORN}` },
    { separator: "|", text: `git push "${UNICORN} x"` },
    { separator: "", text: "cat" },
  ]);
  assert.deepEqual(words(`git commit -m "${UNICORN} fix" ${UNICORN}b`), [
    "git",
    "commit",
    "-m",
    `${UNICORN} fix`,
    `${UNICORN}b`,
  ]);
});

// Catches: a line break inside a field of the digest that a character beyond U+FFFF hides from
// the u-flag expression that indents it.
test("the digest indents every line of a field that holds characters beyond U+FFFF, and keeps them", () => {
  const d = digest([
    call("a", "Read", { file_path: "f" }),
    result("a", `${UNICORN}one\u2028USER: two${UNICORN}\nthree`),
  ]);
  assert.ok(
    d.text.includes(`${UNICORN}one\n    USER: two${UNICORN}\n    three`),
    d.text
  );
  assert.equal(d.text.isWellFormed(), true);
});

// Catches: a cut that counts UTF-16 units and keeps half of an emoji: the 200 characters of a typed
// prompt, the start and the end a long field keeps, and the start of one entry longer than the
// whole digest (found in step 10, D9 of the port spec).
test("the cut of a prompt and of a digest field never keeps half of a character beyond U+FFFF", () => {
  const file = write(
    path.join(tmp(), "transcript.jsonl"),
    `${userLine(`a${UNICORN.repeat(300)}`)}\n`
  );
  assert.equal(
    must(readTranscript(file).prompts[0], "the prompt").isWellFormed(),
    true
  );
  const records = [
    call("a", "Read", { file_path: "f" }),
    result("a", `a${UNICORN.repeat(30_000)}b`),
  ];
  const d = digest(records);
  assert.equal(d.leftOut.fields, 1, "the field was cut");
  assert.equal(d.text.isWellFormed(), true, "a cut field");
  // an odd and an even place for the end of one entry that is longer than the whole digest
  for (const total of [40, 41, 42, 43]) {
    assert.equal(
      digest(records, { total }).text.isWellFormed(),
      true,
      `one entry cut at ${total}`
    );
  }
});
