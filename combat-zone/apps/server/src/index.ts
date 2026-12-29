import { Server, WebSocketTransport } from "colyseus";
import { GAME_ROOM_NAME } from "@combat-zone/shared";
import { GameRoom } from "./rooms/GameRoom.js";
import { serveClient } from "./serveClient.js";

const port = Number(process.env.PORT ?? 2567);

const gameServer = new Server({
  transport: new WebSocketTransport(),
  // During development Vite serves the client instead.
  express:
    process.env.NODE_ENV === "production" ? serveClient() : undefined,
});

gameServer.define(GAME_ROOM_NAME, GameRoom);

void gameServer.listen(port).then(() => {
  console.log(`[CombatZone Server] Listening on port ${port}`);
});
