import { describe, expect, it } from "vitest";
import { UNKNOWN_DEVICE, deviceName } from "./deviceName";

// Real user agent strings, so a browser that also names another one (Edge says "Chrome" and "Safari") is caught.
const UA = {
    edgeWindows:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
    chromeWindows:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    chromeMac:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    safariMac:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
    safariIphone:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    chromeIphone:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
    safariIpad:
        "Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1",
    chromeAndroid:
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    samsungAndroid:
        "Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36",
    firefoxLinux: "Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
    firefoxWindows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
    operaWindows:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 OPR/115.0.0.0",
    chromeOs:
        "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    androidWebView: "Dalvik/2.1.0 (Linux; U; Android 14; Pixel 8 Build/AP2A.240805.005)",
};

describe("deviceName", () => {
    it.each([
        [UA.edgeWindows, "Edge on Windows"],
        [UA.chromeWindows, "Chrome on Windows"],
        [UA.chromeMac, "Chrome on macOS"],
        [UA.safariMac, "Safari on macOS"],
        [UA.safariIphone, "Safari on iPhone"],
        [UA.chromeIphone, "Chrome on iPhone"],
        [UA.safariIpad, "Safari on iPad"],
        [UA.chromeAndroid, "Chrome on Android"],
        [UA.samsungAndroid, "Samsung Internet on Android"],
        [UA.firefoxLinux, "Firefox on Linux"],
        [UA.firefoxWindows, "Firefox on Windows"],
        [UA.operaWindows, "Opera on Windows"],
        [UA.chromeOs, "Chrome on ChromeOS"],
    ])("names a browser by its user agent: %s → %s", (userAgent, name) => {
        expect(deviceName(userAgent)).toBe(name);
    });

    it("names only the system when the browser is unknown", () => {
        expect(deviceName(UA.androidWebView)).toBe("Android");
    });

    it.each([["curl/8.5.0"], ["Go-http-client/1.1"], [""]])(
        "calls a client it can't name an unknown device: %j",
        (userAgent) => {
            expect(deviceName(userAgent)).toBe(UNKNOWN_DEVICE);
        }
    );
});
