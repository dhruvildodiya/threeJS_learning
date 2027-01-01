import { Server, WebSocketTransport } from "colyseus";
import { GAME_ROOM_NAME } from "@combat-zone/shared";
import { GameRoom } from "./rooms/GameRoom.js";
import { serveClient } from "./serveClient.js";
import { serveServerId } from "./serverId.js";

const port = Number(process.env.PORT ?? 2567);

const gameServer = new Server({
  transport: new WebSocketTransport(),
  express: (app) => {
    serveServerId(app);
    // During development Vite serves the client instead.
    if (process.env.NODE_ENV === "production") {
      serveClient()?.(app);
    }
  },
});

// Quick play takes any arena: they take turns anyway, and everyone shares one queue.
gameServer.define(GAME_ROOM_NAME, GameRoom).filterBy(["mode"]);

void gameServer.listen(port).then(() => {
  console.log(`[CombatZone Server] Listening on port ${port}`);
});
