import { registerPushHandlers, type WorkerScope } from "./pushWorker";

// Entry of the service worker bundle (webpack.client.js → dist/client/sw.js, AD-41).
registerPushHandlers(self as unknown as WorkerScope);
