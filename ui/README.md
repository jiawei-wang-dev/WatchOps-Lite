# Investigation UI

The default Go build embeds the ready-to-run web app from [web](../web). You can run the full console with the [workspace profile](../docs/investigation-workspace.md) without a JavaScript build.

This directory contains WatchOps application sources. The studio connects the Go event stream to the [execution tree](src/studio/run-view.tsx), [trace inspector](src/studio/trace-view.tsx) and [evidence graph](src/studio/relations.tsx). [run-model.ts](src/studio/run-model.ts) correlates events with tool calls and calculates self time using the union of child intervals.

## Optional authoring build

The application uses licensed UI components. Their local authoring files are omitted from this public repository. The npm lockfile alone does not provide those files. The checked-in production application already includes the rendered features.

Maintainers with the licensed, adapted component inputs should restore their matching `src/components/` and `src/lib/` trees locally, then run `npm ci`, `npx tsc --noEmit` and `npm run build` from this directory. Keep licensed inputs and registry credentials out of version control. The build targets `../web/observatory.js` and `../web/observatory.css`. Restart the Go build to pick up changes.

[Third-party notices](../THIRD_PARTY_NOTICES.md)
