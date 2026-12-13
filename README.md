# Mosetta Playground

Try the visual editor and build a sample blog with the UI, Blog and i18n kits.
The project uses the published Mosetta packages and needs no other checkout.

## Local development

Use Node.js 24 and pnpm 9.15.9.

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm dev --port 0
```

Open the printed address, then visit `/workbench` to edit the sample.
The home page, blog index and first article use the theme and blog layout in
`prefabs/`. Run `pnpm build` for a standalone build in `dist/`.
CI checks the route table, npm tile references, required settings and rendered HTML.

## Publish the examples

Create a dedicated stage site named `playground` or `playground-<suffix>`.
Use a site-scoped token with page and prefab read, edit and publish access.
Store it in the corresponding GitHub environment as `MOSETTA_TOKEN` and
dispatch **Publish playground** on main. To run locally with that environment variable set:

```sh
pnpm stage stage-cf playground-example
pnpm stage stage-vps playground-example
```

This updates the theme, blog layout, home page, blog and first article through MCP.
Use a sandbox reserved for these examples. The script refuses locked entries and open
drafts. Each document is published separately. The stage supplies its Workbench
routes and editor version. Publish the exact three kit versions to the stage catalog
first. The final check reads the HTML for all three public routes.
