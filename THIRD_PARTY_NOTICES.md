# Third-party notices

The Apache 2.0 license for WatchOps-Lite covers the project's own code. Third-party code, fonts, data and artwork keep their own terms.

The Go server ships the application-specific browser build in `web/observatory.js` and `web/observatory.css`. The files contain integrated runtime code and styles for this application. No commercial component registry, access token, reusable premium library or source map is included.

- [Arc UI](https://uiarc.dev/license) by Elia Kuratli. Free components are covered by the [MIT notice](third_party/licenses/arc-free-LICENSE). The application incorporates Arc Pro, including the sidebar, emoji picker and observability trace. Arc Pro material is excluded from the project’s Apache license.
- [BoardUI](https://www.boardui.com/license), [beUI](https://beui.dev/terms), [Shadcn UI Kit](https://shadcnuikit.com/license) and [ReUI](https://reui.io/) provide UI elements used in the end product. No rights to extract or redistribute commercial components separately are granted.
- [Open-source dependencies and font notices](third_party/licenses/) include React, React Flow, Radix UI, shadcn/ui, AI Elements, Lucide, Tailwind CSS, Geist, Inter and related packages. [Unicode data license](third_party/licenses/unicode-LICENSE) applies to emoji data.

See [UI build notes](ui/README.md) for the boundary between browser assets and authoring dependencies. Go dependencies are recorded in [go.mod](go.mod) and [mcp/go.mod](mcp/go.mod).
