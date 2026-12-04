# gVisor community

This repository will hold the governance documents of the
[gVisor](https://gvisor.dev) project: the governance charter, the Code of
Conduct, the roadmap, and the documentation for maintainers.

> [!IMPORTANT]
> This repository is being set up. Until the move is complete,
> [gvisor/gvisor](https://github.com/gvisor/gvisor) remains authoritative for
> [GOVERNANCE.md](https://github.com/gvisor/gvisor/blob/master/GOVERNANCE.md),
> [CODE_OF_CONDUCT.md](https://github.com/gvisor/gvisor/blob/master/CODE_OF_CONDUCT.md),
> and the roadmap. Propose changes to them there.

## What lives where

After the move:

| Here (gvisor/community) | In gvisor/gvisor |
|---|---|
| Governance charter (`GOVERNANCE.md`) | A file that points here |
| Code of Conduct (`CODE_OF_CONDUCT.md`) | A file that points here |
| Roadmap (`ROADMAP.md`) | — |
| Maintainer manual | — |
| — | Maintainer roster (`governance/maintainers.yaml`, `MAINTAINERS.md`) and trusted bots (`governance/bots.yaml`) |
| — | Specialization areas and `CODEOWNERS` |
| — | Contribution guide, security policy, adopters list |

The maintainer roster stays next to the code, because the review automation of
gvisor/gvisor reads it. Maintainers are still nominated and removed by the vote
that the governance charter describes. The result is recorded in a pull request
to the roster in gvisor/gvisor.

## Contributing

Changes to this repository go through pull requests, which the maintainers,
the code owners of this repository, review. Some changes also need a vote of
the maintainers, as described in the governance charter, for example changes
to the charter itself.

Participation in the gVisor project is governed by the
[CNCF Code of Conduct](https://github.com/cncf/foundation/blob/main/code-of-conduct.md).

## License

[Apache License 2.0](LICENSE).
