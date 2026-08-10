# Stack piece: mysql

## Description

MySQL prerequisites, migration ownership, persistence boundaries, and safe verification.

## Requires

- Nothing.

## Capabilities

- `technology:mysql`
- `capability:relational-database`

## Environment

- Declare the host, port, database, account, and credential input names used by
  the selected MySQL integration. Never place connection values or secrets in
  stack, Program, source, fixtures, or committed configuration.
- A real MySQL server, database, and account are external runtime prerequisites
  unless the project explicitly owns a disposable local test service.
