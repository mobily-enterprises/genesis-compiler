# High assurance

## Description

Security- or reliability-critical work backed by explicit risks and evidence.

## Guidance

- Establish the relevant threat model, trust boundaries, data sensitivity, availability, compliance, and recovery requirements before making a design they could materially change.
- Use established, audited primitives; make critical failure paths and ownership explicit; verify the properties on which safety depends.
- Cryptography, distributed coordination, redundant controls, and similarly advanced machinery still require a concrete risk or obligation. Ask for missing constraints instead of inventing them.
