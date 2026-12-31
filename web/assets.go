package webui

import "embed"

// Files contains the build-free local demo console assets.
//
//go:embed index.html app.js i18n.js operations.js styles.css workbench.js workbench.css console.css catalog.js catalog.css signals.js signals.css observatory.css observatory.js replay.json
var Files embed.FS

// Demo is a self-contained offline workspace, separate from the API client assets.
//
//go:embed demo.html
var Demo []byte
