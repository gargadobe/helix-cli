# Blocks UI + AEM Studio showcase

A working local AEM site assembled with the shared
[Blocks UI library](https://gargadobe.github.io/blocks-ui/). Feature grid, tabs,
accordion, and CTA blocks were installed through Studio and saved as editable
content. Their original decorators run through the existing AEM loader with
isolated foundation styles.

The site starts from `adobe/aem-boilerplate` at
`9a904130e124feebeee199f35eddb8fc8931488e`. Its runtime, navigation, footer, and
original project blocks are retained.

## Run from this checkout

From the `helix-cli` repository root:

```sh
npm ci
cd demos/blocks-ui-showcase
node ../../index.js up --local --studio --open '/.aem/cli/studio?path=/'
```

This uses the CLI source in the same repository; no global AEM CLI installation,
authoring connection, or published site is required. Add `--port 0` if port 3000
is occupied; the server prints the assigned local URL.

Edit content in Studio and choose **Save locally** to update `content/` and the
rendered preview. **Blocks > Blocks UI > Insert** installs another shared block.
Installed blocks and this showcase work without external network access; new
registry downloads require network.

## Develop against a local Blocks UI checkout

Run `npm run registry` in the Blocks UI checkout, then start this demo with:

```sh
AEM_BLOCKS_UI_PATH=/absolute/path/to/blocks-ui \
  node ../../index.js up --local --studio --open '/.aem/cli/studio?path=/'
```

Without that variable, Studio uses the published registry. Installed blocks are
copy-and-own snapshots, not live links. Canonical code is under each block's
`_blocks-ui/` directory, with provenance in `.aem-blocks-ui.json`. Existing
same-name project blocks are never overwritten.

## License and scope

The boilerplate retains its Apache 2.0 license in `LICENSE`. Installed Blocks UI
source has a separate pending-license notice in each `LICENSE.blocks-ui`;
the boilerplate license does not grant distribution rights for that source.
Resolve those rights before redistribution.

This is a local hackathon demo. Published EDS deployments and Universal Editor
integration have not been verified.
