# Segment SGMNT

Segment SGMNT is an audio workspace for recorded radio segments. Creators can create folders, upload and move recordings, and share individual files or folders. Recipients can preview audio in the browser and download the original file.

## Run the prototype

Requires Node.js 24 or newer. From the repository root:

```sh
npm run build
npm start
```

Open http://localhost:8787. Create an account, make a folder, and upload an audio file. To test a handoff, share with a second email, copy the invitation link, then open that link in another browser profile and create an account with the second email. Invitations expire after seven days and must be redeemed from an account using the invited email.

Audio uploads are limited to 40 MB per file. Playback support depends on the browser and audio codec. The download always serves the original file.

## Host the prototype

The Node version listens on loopback. Put it behind an HTTPS reverse proxy and set `SGMNT_ORIGIN` to the public HTTPS origin, `PORT` to the internal port, and `SGMNT_DATA` to an absolute path on a persistent storage volume. Persist and back up that directory, which contains the SQLite database and original audio files. Keep the internal port private and apply request limits at the proxy for public access. The Node version uses local password accounts and private invitation links. Account recovery and email delivery are outside this prototype.

The build also emits a Worker for a Sites host configured with a D1 binding named `DB`, an R2 binding named `BUCKET`, and trusted ChatGPT identity headers. Apply the SQL migration in `drizzle/` before serving traffic. The Worker trusts identity headers supplied by the Sites gateway and must remain behind that gateway. Never expose the raw Worker to direct public requests. The Sites version uses ChatGPT accounts, with shares matched to the recipient’s sign-in email.

GitHub holds the source. Live sign-in and cloud audio need a running server and persistent storage.
