# Backup and recovery

Everything is in the folder `data/` (or the folder in `HIVE_DATA`): the database `hive.db`, the `access-key`, the log and `backups/`. Git ignores it.

```sh
node src/cli.ts backup            # also while HIVE runs, or use Settings
node src/cli.ts restore           # lists the backups
npm stop
node src/cli.ts restore <name>    # replaces the data
```

A backup is a complete copy of the database, checked for integrity after writing. Before a restore, the backup is checked again. Your current data is kept beside it as `hive.db.before-restore-...`, so a restore can be undone.

A backup contains your missions, documents and results in plain form, but not the access key and not a provider key. Keep it as private as the originals. HIVE makes no backups by itself and never deletes one.

## After a crash

Start HIVE again. Interrupted tasks run again, finished ones do not, and missions continue. Missions you had paused stay paused, and an emergency stop stays on.
