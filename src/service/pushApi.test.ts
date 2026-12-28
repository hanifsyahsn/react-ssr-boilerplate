import { afterEach, beforeEach, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import api from "./api";
import { deletePushSubscription, fetchPushKey, savePushSubscription } from "./pushApi";
import { API, pushSubscriptionResponse, server, setupMswServer } from "../test/mswServer";

setupMswServer();

let timeouts: (number | undefined)[];
let spy: number;
beforeEach(() => {
    timeouts = [];
    spy = api.interceptors.request.use((config) => {
        timeouts.push(config.timeout);
        return config;
    });
});
afterEach(() => api.interceptors.request.eject(spy));

it("every push call gives up after 15 s, so a hanging one can't hold up the clean-up of a sign-out", async () => {
    server.use(
        http.post(`${API}/me/push-subscriptions`, () => pushSubscriptionResponse("9", "x")),
        http.delete(`${API}/me/push-subscriptions/9`, () => new HttpResponse(null, { status: 204 }))
    );
    await fetchPushKey();
    await savePushSubscription({ endpoint: "https://push.example.com/1", p256dh: "k", auth: "a" });
    await deletePushSubscription("9");
    expect(timeouts).toEqual([15_000, 15_000, 15_000]);
});
