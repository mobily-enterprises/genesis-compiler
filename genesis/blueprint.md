# Blueprint

## Purpose

Genesis turns a readable description of a software product into a reviewable,
maintainable application without making implementation details the source of
product truth. It serves both people working at a terminal and development
tools that need stable structured results.

## Authority model

Every project has one living Blueprint containing the complete current
high-level product description. Genesis compiles that Blueprint into one
complete Program: precise, readable, stack-independent modules describing the
product's public behavior, data, constraints, composition, and meaningful
failures. Genesis then realizes the accepted Program with an independently
selected Stack as the Machine: executable source, bindings, shared substrate,
and native project records.

Product meaning flows from Blueprint to Program to Machine. A Machine-only
repair leaves Blueprint and Program unchanged when their meaning already
covers the intended result. If a Machine change reveals new or changed product
meaning, Genesis requires the complete Blueprint and Program to be updated
before reconciling the Machine. Existing-project conversion may bootstrap a
reviewed Blueprint, Program, and Machine together; after adoption, Blueprint
is the sole narrative product authority.

## Product workflows

People can create or edit the Blueprint, review and accept a complete Program
proposal, select registered Stack components independently, review and install
a Machine proposal, and verify that the whole project remains current. Later
changes preserve unrelated accepted Program and Machine state.

Genesis can inspect bindings, synchronize an established Program module and
its Machine files, move or remove an established module safely, rebind a
module to a different explicit target, and adopt an existing or partial
codebase through one reviewed conversion plan. Conversion discovers the full
selected scope, preserves unrelated source, and creates complete authority
rather than pretending a partial description is the whole product.

## Review and safety

AI work occurs only in private proposals. The public project changes only when
the user explicitly installs the exact reviewed candidate. Genesis freezes the
relevant authority for each proposal, applies deterministic validation and
stack-native verification, detects concurrent changes, preserves ownership and
shared substrate boundaries, and supports safe retry, abort, and recovery.
Repeated operations converge without another model call when nothing changed.

Program stays readable and implementation-independent. Stack knowledge may
explain how to realize Program but cannot redefine product meaning. Machine
bindings identify the exact files implementing each Program module, while
shared framework-maintained ledgers and projections remain separate substrate
authority.

## Interfaces

The standalone command line provides human output plus JSON and JSON-lines for
controllers. The public library exposes the same Blueprint, Program, Machine,
Stack, lifecycle, synchronization, and conversion operations for other tools.
Vibe64 can invoke these operations through the public package boundary without
receiving hidden filesystem or model authority.
