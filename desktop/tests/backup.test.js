const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const backup = require("../src/backup");

function tempHome() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mtos-backup-"));
  const home = path.join(root, "home");
  for (const relative of ["pgdata", "assets", "state/upstream", "state"]) fs.mkdirSync(path.join(home, relative), { recursive: true });
  fs.writeFileSync(path.join(home, "pgdata", "PG_VERSION"), "16\n");
  fs.writeFileSync(path.join(home, "pgdata", "base.bin"), "database bytes");
  fs.writeFileSync(path.join(home, "assets", "lesson.txt"), "uploaded file");
  fs.writeFileSync(path.join(home, "state", "upstream", "memory.json"), '{"memory":true}');
  // Not part of a snapshot: the deletion ledger and the mail inbox database stay put.
  fs.writeFileSync(path.join(home, "state", "deletion-ledger.jsonl"), "ledger\n");
  return home;
}

function at(second) {
  return new Date(2026, 0, 2, 3, 4, second);
}

test("a snapshot follows the OfflineBackup manifest shape and covers the three data folders", async () => {
  const home = tempHome();
  const now = at(5);
  const result = await backup.createSnapshot({ home, now });

  assert.equal(result.path, path.join(home, "backups", backup.formatStamp(now)));
  assert.equal(result.manifest.version, 1);
  assert.equal(result.manifest.created_at, now.toISOString());
  assert.equal(
    Date.parse(result.manifest.expires_at) - Date.parse(result.manifest.created_at),
    backup.BACKUP_DAYS * 24 * 60 * 60 * 1000,
  );
  assert.deepEqual(Object.keys(result.manifest.files).sort(), [
    "assets/lesson.txt",
    "pgdata/PG_VERSION",
    "pgdata/base.bin",
    "state/upstream/memory.json",
  ]);
  assert.equal(fs.readFileSync(path.join(result.path, "pgdata", "base.bin"), "utf8"), "database bytes");
  assert.ok(!fs.existsSync(path.join(result.path, "state", "deletion-ledger.jsonl")), "the ledger is never packaged");
  assert.ok(result.bytes > 0);
});

test("only the newest snapshots are kept", async () => {
  const home = tempHome();
  for (let second = 0; second < 7; second += 1) await backup.createSnapshot({ home, now: at(second), retention: 5 });

  const remaining = backup.listSnapshots(home);
  assert.equal(remaining.length, 5);
  assert.deepEqual(
    remaining.map(snapshot => snapshot.name),
    [6, 5, 4, 3, 2].map(second => backup.formatStamp(at(second))),
    "newest first, the two oldest removed",
  );
});

test("verification refuses a changed file, an extra file and an expired manifest", async () => {
  const home = tempHome();
  const snapshot = (await backup.createSnapshot({ home, now: at(10) })).path;

  const damaged = path.join(snapshot, "pgdata", "base.bin");
  const original = fs.readFileSync(damaged);
  fs.appendFileSync(damaged, "tampered");
  await assert.rejects(backup.verifySnapshot(snapshot, { now: at(11) }), /checksum failed/i);
  fs.writeFileSync(damaged, original);
  await backup.verifySnapshot(snapshot, { now: at(11) });

  fs.writeFileSync(path.join(snapshot, "pgdata", "extra.bin"), "extra");
  await assert.rejects(backup.verifySnapshot(snapshot, { now: at(11) }), /inventory does not match/i);
  fs.rmSync(path.join(snapshot, "pgdata", "extra.bin"));

  const manifestFile = path.join(snapshot, backup.MANIFEST);
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  manifest.expires_at = new Date(at(10).getTime() - 1000).toISOString();
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  await assert.rejects(backup.verifySnapshot(snapshot, { now: at(11) }), /expired/i);
});

test("restore refuses a damaged snapshot before it touches the current data", async () => {
  const home = tempHome();
  const snapshot = (await backup.createSnapshot({ home, now: at(20) })).path;
  fs.appendFileSync(path.join(snapshot, "pgdata", "base.bin"), "tampered");

  fs.writeFileSync(path.join(home, "pgdata", "base.bin"), "current data");
  await assert.rejects(backup.restoreSnapshot({ home, source: snapshot, now: at(30) }), /checksum failed/i);

  assert.equal(fs.readFileSync(path.join(home, "pgdata", "base.bin"), "utf8"), "current data");
  assert.equal(
    fs.readdirSync(home).filter(name => name.includes("before-restore")).length,
    0,
    "nothing was moved aside",
  );
});

test("restore replaces the data and keeps the previous database folder aside", async () => {
  const home = tempHome();
  const snapshot = (await backup.createSnapshot({ home, now: at(40) })).path;

  fs.writeFileSync(path.join(home, "pgdata", "base.bin"), "second database");
  fs.writeFileSync(path.join(home, "assets", "lesson.txt"), "second upload");
  const result = await backup.restoreSnapshot({ home, source: snapshot, now: at(50) });

  assert.equal(fs.readFileSync(path.join(home, "pgdata", "base.bin"), "utf8"), "database bytes");
  assert.equal(fs.readFileSync(path.join(home, "assets", "lesson.txt"), "utf8"), "uploaded file");
  assert.equal(fs.readFileSync(path.join(home, "state", "upstream", "memory.json"), "utf8"), '{"memory":true}');

  const aside = result.movedAside.find(moved => moved.from === path.join(home, "pgdata"));
  assert.ok(aside, "the previous database folder was moved aside");
  assert.match(path.basename(aside.to), /^pgdata\.before-restore-\d{8}-\d{6}$/);
  assert.equal(fs.readFileSync(path.join(aside.to, "base.bin"), "utf8"), "second database");
  assert.equal(result.restored.length, 3);
});

test("formatBytes is human readable and formatStamp is a sortable local time", () => {
  assert.equal(backup.formatBytes(512), "512 B");
  assert.equal(backup.formatBytes(2048), "2.0 KB");
  assert.equal(backup.formatStamp(new Date(2026, 0, 2, 3, 4, 5)), "20260102-030405");
});
