# Backup and recovery

Everything is in the folder `data/` (or the folder in `HIVE_DATA`): the database `hive.db`, the `access-key`, the log and `backups/`. Git ignores it.

```sh
node src/cli.ts backup            # also while HIVE runs, or use Settings
node src/cli.ts restore           # lists the backups
npm stop
node src/cli.ts restore <name>    # replaces the data
```

A backup is a complete copy of the database, checked for integrity after writing. Before a restore, the backup is checked again. Your current data is kept beside it as `hive.db.before-restore-...`, so a restore can be undone.

A backup contains your missions, documents and results in plain form, but not the access key and not a provider key. Keep it as private as the originals. HIVE never deletes a backup.

## Updates

When a new version changes the form of the data, HIVE saves a checked backup before it touches anything. The terminal or `data/hive.log` tells its name. If the backup fails, HIVE does not start, and the data stays as it is. The change itself happens completely or not at all.

An older version refuses data of a newer one. To go back, install the older version and restore that backup. Missions made after the update are then missing.

## After a crash

Start HIVE again. Interrupted tasks run again, finished ones do not, and missions continue. Missions you had paused stay paused, and an emergency stop stays on.
