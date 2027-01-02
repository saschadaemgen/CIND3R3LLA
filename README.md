<p align="center">
  <img src=".github/assets/cinderella_banner.png" alt="CIND3R3LLA" width="100%">
</p>

<h1 align="center">CIND3R3LLA</h1>

<p align="center">
  <b>A self-hosted AI assistant for SimpleX groups.</b><br>
  She is a character in your group who talks, searches the web, plays music and knows your documents,<br>
  and the AI behind her runs on your own hardware, unless you decide to connect her to Claude.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="License: AGPL-3.0"></a>
  <img src="https://img.shields.io/badge/version-0.0.1--alpha-orange" alt="Version: 0.0.1 alpha">
  <img src="https://img.shields.io/badge/platform-Linux-lightgrey" alt="Platform: Linux">
  <a href="https://cind3r3lla.com"><img src="https://img.shields.io/badge/website-cind3r3lla.com-ec4a89" alt="Website: cind3r3lla.com"></a>
</p>

CIND3R3LLA is the software. Cinderella is our bot running on it.

## What it is

CIND3R3LLA is for people who run a group on the SimpleX network and want an assistant in it that they control.
It runs on your own server as one process, and its language model runs on a machine you control.
A web console sets up the bot, her character and what she may do.
It costs nothing and is licensed under AGPL-3.0.

## What she does today

- **Conversation:** she answers in the group, with a character you write and tune.
- **Your documents:** she answers from documents you give her and names the one she used.
- **Web search:** she looks things up and states the sources. Off until you turn it on.
- **Crypto prices:** she answers price and conversion questions.
- **Music:** she plays tracks from your library, with cover art where a track has it.
- **Public stream:** consenting members' words, media, names, profile pictures and reactions appear on a searchable website.
- **Channel bridge:** posts from a SimpleX channel arrive in your group, attributed to their origin.
- **Console:** passkey sign-in, bot setup, content and consent overview, plugins, backups status and audit log.

## Principles

**The model runs on your hardware.**
Conversation is not sent to an external model provider unless an operator enters a key for one and switches it on: today that is Claude, by Anthropic, and only for what is said to her, without names of members. Without a key nothing is ever sent, the local model's address may never be a public one, and a secure installation (`SECURE_INSTALLATION=true`) has no way to an outside model at all.
Web search and price lookups, when in use, send their query to the provider you choose.

**Nothing a member posts is published without that member's consent.**
A member opts in by asking her in their own words (shortcut: `/publish`), she asks back once what that covers, and publication counts from that moment on.
Telling her to take it back (shortcut: `/unpublish`) is enough: everything is hidden at once, and the member chooses whether it is kept or deleted.
Profile pictures and reactions are covered only when the member's consent names them.

**Her rules are readable: The Book of Eli.**
The rules the model is given are rows in the database, which you can read and edit in the console, with their history.
Members can ask her for a law from the Book; some rules are withheld from them.

## See it live

- [Try the Admin Panel](https://demo.cind3r3lla.com) with sample data (nothing leaves your browser)
- [Talk to Cinderella in her demo group](https://smp2.simplexonflux.com/g#Wz6TokXY1MGT-gwznzfY0JsLLXFNVtVN9bllnh_ZDEc) (open the link in SimpleX Chat)
- [The activity stream](https://cind3r3lla.com/en/activity): what she posts there and what members chose to publish
- [The website](https://cind3r3lla.com)

## Run it yourself

You need:

- A Linux server (we use Debian) with systemd and nginx
- Node.js 20.9 or newer
- PostgreSQL with the pgvector extension
- A hostname with TLS for the console
- For the AI: [Ollama](https://ollama.com) on a machine you control, with a chat model and `nomic-embed-text`.
  Our bot runs `qwen3:14b`, which needs about 13 GB of GPU memory.

The application itself installs like this:

```bash
git clone https://github.com/saschadaemgen/CIND3R3LLA.git /opt/cinderella
cd /opt/cinderella
npm ci && npm run build && npm run native:install
```

`native:install` downloads the SimpleX core and checks its SHA-256.
Then come the database, the environment file, the migrations, the service and joining your group.
The [deployment runbook](deploy/RUNBOOK.md) is the full guide; [`.env.example`](.env.example) lists the settings.
The AI is off until you enable it both in the environment and in the console.

**Back up `MEDIA_SECRET` separately.** If you set it, media originals are encrypted with it, and losing or changing it makes them unreadable.

## Status

Alpha. It runs in production, and parts of it are not finished:

- Moderation counts violations and can warn, but cannot mute, block or remove anyone: enforcement is locked.
- Child-safety screening has its storage and quarantine side, but no screening provider is connected.
- The welcome plugin is built, but its live cases are not proven.
- Long-term memory about individual members is not built.
- The embeddable web component is not built; embedding works through an iframe.
- GPU telemetry is not integrated.
- SimpleX is the only chat network.

## Documentation

Six living technical documents, maintained from the code:

- [Architecture](docs/architecture.md)
- [Security](docs/security.md)
- [Wire formats](docs/wire-format.md)
- [Feature backlog](docs/feature-backlog.md)
- [Decision log](docs/decisions.md)
- [Chat adapter contract](docs/adapter-contract.md)

Also:

- [The product in detail](docs/overview.md): each capability, plugins, moderation, hardware measurements, verification and contributing
- [Deployment runbook](deploy/RUNBOOK.md) and [backups](deploy/BACKUP.md)

## Security and privacy

The console uses passkeys and listens only on localhost behind nginx TLS.
No SimpleX port is exposed, and untrusted text such as web results cannot make the model perform an action.
Server secrets are read from the environment, and provider API keys entered in the console are stored encrypted.
The details are in [docs/security.md](docs/security.md).

To report a security problem, write to [info@cind3r3lla.com](mailto:info@cind3r3lla.com) rather than opening a public issue.
Other problems go to the [issue tracker](https://github.com/saschadaemgen/CIND3R3LLA/issues).

## License

[GNU Affero General Public License v3.0](LICENSE). See [`NOTICE`](NOTICE) for third-party attributions.

Built on SimpleX. Not affiliated with SimpleX Chat.
