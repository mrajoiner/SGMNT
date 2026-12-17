CREATE TABLE folders (id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE tracks (id TEXT PRIMARY KEY, owner TEXT NOT NULL, folder TEXT REFERENCES folders(id), name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, created INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE shares (kind TEXT NOT NULL, item TEXT NOT NULL, email TEXT NOT NULL, PRIMARY KEY(kind,item,email));
--> statement-breakpoint
CREATE INDEX tracks_owner ON tracks(owner);
--> statement-breakpoint
CREATE INDEX tracks_folder ON tracks(folder);
--> statement-breakpoint
CREATE INDEX folders_owner ON folders(owner);
--> statement-breakpoint
CREATE INDEX shares_recipient ON shares(email,kind,item);
--> statement-breakpoint
CREATE TABLE invitations (token TEXT PRIMARY KEY, kind TEXT NOT NULL, item TEXT NOT NULL, email TEXT NOT NULL, expires INTEGER NOT NULL);
