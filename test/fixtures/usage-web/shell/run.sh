#!/usr/bin/env bash
source ./lib.sh

main() {
  greet world
  helper
  ls -la
}

helper() {
  echo done
}

main "$@"
