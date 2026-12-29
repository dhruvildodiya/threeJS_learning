import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import type { ServerOptions } from "colyseus";

type ConfigureApp = NonNullable<ServerOptions["express"]>;

/** The parts of Express used here; its types are not installed. */
interface FileRequest {
  readonly path: string;
  acceptsEncodings(encoding: string): string | false;
}
interface FileResponse {
  set(header: string, value: string): void;
  vary(header: string): void;
  type(extension: string): void;
  sendFile(file: string, options: { root: string; cacheControl: false }): void;
}

const CLIENT_DIR = path.resolve(import.meta.dirname, "../../client/dist");

/**
 * Lets one server run the whole game: the page and its files next to the
 * matches, on the same address. Undefined if the client was not built.
 */
export function serveClient(root = CLIENT_DIR): ConfigureApp | undefined {
  if (!existsSync(path.join(root, "index.html"))) {
    return undefined;
  }
  const files = new Set(
    readdirSync(root, { recursive: true, encoding: "utf8" }).map((file) =>
      file.split(path.sep).join("/")
    )
  );

  return (app) => {
    const send = (req: FileRequest, res: FileResponse, next: () => void) => {
      const file = req.path === "/" ? "index.html" : req.path.slice(1);
      if (!files.has(file) || !path.extname(file)) {
        next();
        return;
      }
      // Vite puts a hash in these names, so they never change.
      const cacheControl = file.startsWith("assets/")
        ? "public, max-age=31536000, immutable"
        : file === "index.html"
          ? "no-cache"
          : "public, max-age=3600";
      res.set("Cache-Control", cacheControl);
      res.vary("Accept-Encoding");
      // Made by apps/client/compress.mjs.
      const isCompressed =
        files.has(`${file}.br`) && req.acceptsEncodings("br") === "br";
      if (isCompressed) {
        res.type(path.extname(file));
        res.set("Content-Encoding", "br");
      }
      res.sendFile(isCompressed ? `${file}.br` : file, {
        root,
        cacheControl: false,
      });
    };
    app.get(["/", "/{*file}"], send);
  };
}
