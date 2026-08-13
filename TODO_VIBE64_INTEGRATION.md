# TODO: integrate Vibe64 only after Genesis is proven

Genesis already supports shared app-server connections, exact idle-thread
resume, attributed progress, steering, and interruption. Keep Vibe64 unchanged
until repeated real companion runs are useful without hand-holding. Then add a
thin adapter against `createProjectAppServerRunner`; do not add relays,
confinement profiles, split executors, or a second app-server.
