# genesis-stack

The optional first-party technology catalog for `genesis-compiler`.

This one package contains the complete curated set of Genesis Stack pieces for
the supported languages, databases, UI libraries, and frameworks. It is kept
separate from the compiler so Genesis remains usable without any technology
catalog or framework dependency.

Install both packages when you want the curated catalog:

```bash
npm install --global genesis-compiler genesis-stack
```

Select from it explicitly the first time:

```bash
genesis stack list --stack-package genesis-stack
genesis stack add --stack-package genesis-stack cpp
genesis stack add --stack-package genesis-stack jskit jskit-mysql
```

Genesis records `genesis-stack` in `genesis/stack.md`, so later commands and
other hosts resolve the same catalog without another flag.

The package contains static Markdown declarations only. Genesis reads its
manifest and Stack pieces; it never imports or executes catalog code. A piece
may point to a technology's authoritative Agent Skill. For example, the JSKIT
piece points to the skill owned by `@jskit-ai/agent-docs`.

New curated technologies should normally contribute a piece to this catalog.
Do not add technology-specific knowledge or dependencies to
`genesis-compiler`, and do not create one catalog package per framework unless
the single-catalog model becomes genuinely unworkable.
