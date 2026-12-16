import { defineConfig } from "vite";

// base "./" : le jeu marche depuis n'importe quel dossier, par exemple /builds/not-human/ sur InsertCoin.
export default defineConfig({ base: "./", build: { outDir: "dist", assetsInlineLimit: 0 } });
