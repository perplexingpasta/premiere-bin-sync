# A CEP panel, not UXP, and only while Premiere is open

Premiere has no headless scripting host: nothing outside the app can import into a project, so the
mirror has to live inside Premiere as a panel, and it stops when the panel or Premiere closes. We
chose CEP (Node.js plus ExtendScript) over UXP because CEP was proven on Premiere 26.5.1 on this
machine (panel, Node, bridge, imports) and gives full Node for scanning and files; UXP also works
there and stays the fallback.

## Consequences

Adobe has said CEP will be removed eventually. The engine is kept pure Node with no Premiere in it,
so a UXP port replaces only `jsx/`, `js/host.js` and `js/panel.js`.
