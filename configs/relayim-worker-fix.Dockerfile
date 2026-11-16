FROM relayim/message-worker:phase9
COPY --chown=relayim:relayim relayim-message-worker /usr/local/bin/relayim-message-worker
