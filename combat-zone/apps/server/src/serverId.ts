import { randomUUID } from "node:crypto";
import { SERVER_ID_PATH } from "@combat-zone/shared";
import type { ServerOptions } from "colyseus";

/**
 * New on every start. Rooms do not survive a restart, and this is how players
 * who cannot get back into theirs find out that it happened.
 */
export const SERVER_ID = randomUUID();

export const serveServerId: NonNullable<ServerOptions["express"]> = (app) => {
  app.get(
    SERVER_ID_PATH,
    (
      _req: unknown,
      res: { set(header: string, value: string): void; send(body: string): void }
    ) => {
      // In development the page comes from another port.
      res.set("Access-Control-Allow-Origin", "*");
      res.set("Cache-Control", "no-store");
      res.set("Content-Type", "text/plain");
      res.send(SERVER_ID);
    }
  );
};
