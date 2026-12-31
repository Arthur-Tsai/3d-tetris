# 3D Tetris

Play it at https://arthur-tsai.github.io/3d-tetris/ with a keyboard, or on a phone or tablet with the on-screen buttons.

Every push to `main` is tested and published there. `npm run build` also writes an offline copy, `3D Tetris.html`, to the parent folder.

For development, run `npm install`, then:

- `npm run dev`: dev server at http://localhost:5199
- `npm test`, `npm run typecheck`: rule tests and type check
- `npm run build`: regenerate `3D Tetris.html`

`src/game.ts` holds the rules (well size, pieces, speed, scoring), `src/render.ts` the graphics, `src/audio.ts` the sound, and `src/main.ts` the controls and interface.

## Versus

Online play connects two browsers directly (WebRTC). The free public PeerJS service is only used to match room codes, so both players need internet access and the same version of the game. `src/net.ts` is the connection, `src/protocol.ts` the messages, and `ATTACK` in `src/game.ts` sets how much garbage each clear sends.

To try it alone, run `npm run dev` and open http://localhost:5199/tests/duo.html, which shows two games side by side.
