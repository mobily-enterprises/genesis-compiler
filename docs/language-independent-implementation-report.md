# Language-independent Genesis implementation report

Status: completed evidence record for branch `genesis-next`.

> Historical record: this report predates the simplified compact-stack and
> Agent Skills architecture. Current behavior is defined by README.md,
> genesis/entrypoint.md, genesis/guide.md, genesis/stewardship.md,
> genesis/types.md, and BLUEPRINT_TO_PROGRAM_TO_MACHINE_PLAN.md.

This report records the implementation and experiments required by
`neutral-future.todo`. It judges parity by public behavior and contracts, not by
private file layout or byte-for-byte source identity.

## Preserved baseline

- The target-bound source baseline is tagged
  `genesis-target-bound-v0-baseline`.
- `docs/target-bound-v0-contract.md` freezes the seventeen original public
  library operations, CLI behavior, Vibe64 descriptor boundary, diagnostics,
  progress, atomicity, and resumability.
- `docs/target-bound-assumptions.md` inventories the filename-, extension-,
  environment-, and package-specific assumptions that had to be removed or
  isolated.
- Target-bound `.js.md`, `.mjs.md`, `.vue.md`, and `.html.md` modules remain
  compatibility shorthand.

## Implemented model

Genesis now distinguishes:

- neutral Program identity;
- public-boundary kind;
- execution environment;
- schema-version-three realization binding;
- installed target adapter;
- native retained manifests and distributed assets.

One resolver maps Program identities, primaries, and exact auxiliaries in both
directions. Ordinary synchronization follows that resolved architecture and
cannot change a module's environment, primary, auxiliaries, target adapter,
transport, or packaging system.

The committed realization remains under `.genesis/ownership/` for compatibility
with existing projects. Schema version three records a neutral `programFile`,
one environment, one primary, exact auxiliaries, and reviewed boundary evidence.
The deterministic `.genesis/index/realizations.json` reverse index is generated,
disposable, and non-authoritative.

## Execution environments and stack composition

`genesis/stack.md` remains the only authoritative technology and architecture
context. Stack pieces may contribute compatible fragments to stable
project-local execution-environment identities. Genesis deterministically
unions applicable components, constraints, and compatible dependencies; it
rejects contradictory kinds or dependency modes. A browser may never use a
server in-process.

Atomic compilation receives the selected environment, its permitted direct
dependencies, the applicable component closure, relevant native manifests,
public dependency contracts, shared semantic types, current and accepted
realization state, explicit compilation hints, and complete repair diagnostics.

## Installed target adapters

JavaScript/MJS, Vue, HTML, and Python use one internal target-adapter contract
for recognition, prompt selection, syntax validation, public-surface analysis,
linkage validation, and candidate diagnostics. An unavailable adapter is a
binding-capability failure, not a claim that the source language is invalid.
Unbound source with an unknown suffix remains reviewable retained or auxiliary
source.

## Cross-environment realization

Program Uses remain semantic. Cross-environment implementation is confirmed by
paired `transport-client` and `transport-server` realization evidence naming
one exact resource and the corresponding used/provided symbols. Same-environment
framework navigation may use reviewed `route` evidence. Routes, protocol
mechanics, serialization, and client libraries remain out of Program unless
they are independently required public behavior.

## Explicit rebinding

`rebindModule()` and `genesis rebind` are proposal-first, durable, resumable,
and abortable. Planning and verification preserve the established
implementation. Writing revalidates the branch, base, Program, stack,
realization, implementation, dependencies, and native context before atomic
installation.

The bounded second-target proof is preserved at:

`/home/merc/Development/current/genesis-neutral-python-rebind-2026-07-26.beJGsJ`

Its final proof commit is `77b0569`. One neutral server module was rebound from
JavaScript to Python without changing its Program identity or browser consumer,
then exercised through Program-first change, implementation-first repair, and
no-change convergence. `generation-ledger.md` in that fixture records the exact
steps and evidence.

## Neutral Genesis self-host

The durable working fixture is:

`/home/merc/Development/current/genesis-neutral-selfhost-2026-07-26.3mguGc`

It contains retained Program, stack, realizations, manifests, prompts, schemas,
stack pieces, and a public realization-independent oracle. All managed
implementation began absent and was generated from neutral Program. Its
`generation-ledger.md` records generation and repair separately.

The final proof commit is `2587484`. The frozen public oracle passes 133/133,
`genesis check` is clean, the generated library exposes exactly the nineteen
Program operations, the CLI and machine-readable behavior pass, and the Vibe64
descriptor satisfies its public contract. The generated compiler then
synchronized its own neutral `genesis/library.md`; a second invocation selected
`NO_CHANGE`, invoked no AI, and wrote nothing. The private implementation is
intentionally different from the original JavaScript decomposition.

## Mixed-environment JSKIT proof

The first clean construction attempt is preserved at:

`/home/merc/Development/current/genesis-neutral-jskit-proof-2026-07-26.R14pc8`

The current durable proof, restarted after correcting the candidate-path
contract, is:

`/home/merc/Development/current/genesis-neutral-jskit-proof2-2026-07-27.j0bWxF`

The completed clean conversion retry is:

`/home/merc/Development/current/genesis-neutral-jskit-proof2-retry-2026-07-27`

Its final evidence commit is `0608fc8`. It began with a minimal user-owned
`## Provided` section and the mechanically composed `jskit-mysql` dependency
closure. Its stack projection contains separate browser, server, command-line,
and build environments. Initialization used the real JSKIT scaffolder and
native package lifecycle.

Three successive accepted development paths now pass:

1. Program-first browser behavior followed by an implementation-only responsive
   refinement and `NO_CHANGE` convergence.
2. The real JSKIT `feature-server-generator`, a bounded conversion hint,
   partial-tree conversion into three reviewed modules, complete Program
   linking, native stack verification, and repeated `converged` discovery.
3. A native-generator lint defect repaired in owned implementation, reverse
   synchronization that left Program byte-identical, durable conversion
   resumption, complete native verification, and `NO_CHANGE` for every new
   module.

`GENESIS_GENERATION_REPORT.md` in the completed fixture contains the commands,
rejected architecture, exact repairs, preservation boundary, and verification
ledger.

## Minimal default-web intent proof

The deterministic stack-only proof is:

`/home/merc/Development/current/genesis-minimal-web-proof-2026-07-27.PrClPK`

The direct initialization proof is:

`/home/merc/Development/current/genesis-minimal-web-init-proof-2026-07-27.V1WKil`

The exact one-line request `Make a web app.` selects the registered
`web-application` recipe without AI. That recipe requests `jskit-mysql`; the
mechanical component closure is `nodejs`, `jskit`, `mysql`, and
`jskit-mysql`. The resulting direct `init` used JSKIT's native scaffolder,
prepared dependencies, passed server/client/lint/build/browser verification,
created thirteen Program modules plus shared types, and installed the complete
application.

That proof was resumed after fixing a generic built-document validation defect.
Its first construction session had already inspected a sibling proof before
the constructor's local-evidence contract was hardened, so it is retained as
functional evidence rather than the final clean-room authority. The current
constructor contract permits only its candidate, exact Context files, installed
tool help, and authoritative version-matched documentation.

## Research findings

1. AI generation is useful but not an infallible compiler. Generated
   implementation must remain precious, synchronizable project state.
2. Public Program plus a frozen public oracle permits substantially different
   private decompositions. Tests that require heading punctuation, ANSI layout,
   or private helper structure are not valid parity gates.
3. Architecture must be selected during initialization, conversion, explicit
   stack work, or rebind. Letting ordinary sync reconsider it would destroy
   accumulated implementation knowledge.
4. Framework composition needs explicit realization evidence. Static-import
   validation alone incorrectly rejects route navigation and cross-process
   calls.
5. Stack components need deterministic environment-fragment composition;
   otherwise every atomic agent rediscovers a framework's browser/server
   topology.
6. Native packaging should remain native. No demonstrated operation currently
   requires a universal distribution-unit manifest, so that metadata remains
   deliberately deferred.
7. A durable candidate's physical path is not application architecture. During
   the first clean JSKIT proof, Vite rejected the constructor's workspace
   because it lived beneath Git control metadata, and the construction agent
   added a lasting filesystem allowance. Genesis already runs its authoritative
   stack verification from a disposable source copy; the Program, constructor,
   and independent-review contracts now also require optional path-sensitive
   development checks to use such a presentation copy and reject project
   configuration added solely for Genesis's private path. The final JSKIT proof
   was repeated without that workaround and is the proof ending at `0608fc8`.
8. Secret handling must distinguish authority from fixtures. The first JSKIT
   review incorrectly rejected the native workflow's synthetic, job-local
   MariaDB credential as though it were a copied runtime secret. The Program
   and review contract now forbid supplied or externally useful credentials
   while permitting a clearly synthetic value required solely by an ephemeral
   local or CI service. This preserves native, repeatable verification without
   normalizing real credential literals.
9. Initialization needs a different stack-review boundary from conversion of
   an established project. Standalone conversion correctly previews a curator
   change and waits for explicit developer review. During initialization,
   however, the entire native application is still one private candidate. The
   first durable JSKIT assimilation successfully discovered missing framework
   ownership guidance and produced a validated stack candidate, but stopped
   before using it. Initialization now installs that validated stack only
   inside its private workspace and replans against the same verified native
   implementation for at most three distinct enrichment cycles. It never
   changes the real project during this loop and preserves every candidate and
   diagnostic.
10. A target adapter's synchronization capability does not imply safe
    mechanical source relocation. The Python experiment supplied parsing,
    surface, syntax, and linkage validation but not Python import rewriting.
    Target-bound moves now require an explicit adapter
    `pathReferenceRewrite` capability and fail precisely before changing files
    when it is absent. Neutral Program-identity moves remain language
    independent because they do not move implementation.
11. The aggregate realization index is a public machine-readable contract for
    the City and file manager, even though it is generated state. The self-host
    proof exposed an implementation that wrote a semantically similar but
    structurally different private index. `genesis/types.md` now defines its
    exact minimal keys and deterministic ordering, and synchronization,
    lifecycle work, checking, and rebinding refresh the same artifact.
12. A generated implementation needs a frozen, realization-independent repair
    oracle. The neutral self-host began at 53/124 public assertions and reached
    127/131 without copying implementation. The remaining failures exposed
    narrow realization defects—conversion state classification, route-resource
    evidence, signal propagation, and progress forwarding—not a need for
    byte-identical private architecture. Exact diagnostics were returned to the
    same precious generated implementation while Program remained the
    authority for behavior; the final result passes 133/133.
13. Technology research must remain bounded even when live documentation is
    allowed. During the resumed JSKIT curator pass, the model attempted to
    search sibling local projects after the clean candidate contained no
    installed agent documentation. The turn was cancelled before its result
    could be accepted. The Program and curator prompt now forbid parent,
    sibling, unrelated-checkout, host-cache, and external-dependency reads;
    missing local guidance must come from installed tool help or authoritative
    documentation for the exact version in this project's lock/generator
    evidence. Changing the curator contract hash forces a fresh session while
    preserving the durable application and diagnostics.
14. Known product intent should not consume architecture-selection AI. The
    exact default request `Make a web app.` now selects the registered
    `web-application` recipe and composes the `jskit-mysql` dependency closure
    mechanically. Explicit known pieces are likewise mechanical; only
    ambiguous prose uses the bounded selector, and only unknown technology
    enters durable stack research.
15. Program-to-implementation linkage must recognize declarative and built
    document bindings, not force source-language imports. The default-web
    initializer produced a server that serves the retained `dist/index.html`
    application document without importing HTML as a JavaScript symbol.
    Validation now accepts the exact semantic document name in Program plus
    the exact source or built filename in owned implementation; prompts forbid
    inventing an HTML loader or wrapper.
16. Conversion environment validation belongs before Program drafting. A
    JSKIT feature proposal initially placed a descriptor-owned server provider
    in `command-line`, then attempted to hide the impossible imports by
    removing Program Uses. Proposal validation now maps every direct production
    import through proposed ownership and rejects undeclared or transport-only
    environment directions with both paths, modules, environments, and
    imported names. The repaired plan correctly made the complete feature
    package a server plugin.
17. Verification failure is a legitimate development checkpoint, not grounds
    to discard conversion. Conversion journals now retain exact expected input
    states and refresh them after final ownership and Program projection work.
    A separately repaired and synchronized owned module can be accepted on
    resume only after every established module is reconciled, the read-only
    Program check passes, no conversion gap remains, and no unrelated input
    changed. The JSKIT proof exercised this path after a native generator
    emitted one lint-invalid unused parameter.
18. Atomic synchronization needs the same clean-room local-evidence boundary as
    initialization and stack research. One reverse-sync turn found absent
    dependency documentation in a sibling proof checkout. Its conclusion was
    independently obvious and correct, but the evidence path was invalid.
    Atomic prompts now permit only the candidate, capsule, and exact stack
    Context files; missing material framework guidance must become
    `STACK_CONTEXT_INCOMPLETE` for the central curator rather than being
    copied from another run.

## Final verification

The branch-level verification completed on 2026-07-27:

- complete regression: 261/261 passed;
- public realization-independent suite: 141/141 passed;
- Program structural suite: 61/61 passed;
- target-adapter conformance suite: 5/5 passed;
- implementation-hardening suite: 119/119 passed;
- deterministic `genesis check`: `status: ok`; an immediate second check found
  all five Program projections, the stack projection, and the realization
  index current and wrote nothing;
- JavaScript and MJS syntax: 81/81 files passed `node --check`;
- `git diff --check`: passed;
- packed clean-consumer install: the produced
  `genesis-compiler-0.1.0.tgz` installed, exposed nineteen operations, and its
  installed CLI printed help;
- neutral self-host parity and convergence: final proof commit `2587484`;
- mixed-environment JSKIT successive development: final proof commit `0608fc8`;
- Python rebind, cross-environment evolution, implementation-first repair, and
  convergence: final proof commit `77b0569`.

The distribution-unit phase was deliberately resolved by deferral: none of
these three independent proofs requires a second Genesis packaging authority
beyond stack, realization metadata, and native manifests.
