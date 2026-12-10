// A process that a stub tool started and left behind (endButLeaveAProcess in lib.mjs).
import { record, stayAlive } from "./lib.mjs";

record("leftover");
stayAlive();
