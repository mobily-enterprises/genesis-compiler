# Genesis compiler package descriptor

Declares the standalone Genesis compiler package boundary without participating
in runtime synchronization.

## Boundary

`library`

External consumers: The Vibe64 host outside this Program graph loads the distributed package descriptor.

## Uses

- Nothing outside this file.

## Provides

### `default`

The default export is the immutable [Vibe64 package descriptor]. Every nested
field uses the exact shape and literal defined by that type; no legacy
descriptor aliases are emitted.
