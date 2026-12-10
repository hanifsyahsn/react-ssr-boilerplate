// A short, readable name for a signed-in device ("Edge on Windows") from the user agent the backend stored.
// Hand-written on purpose (no parser library in the client bundle): it only has to tell the user which of their
// devices a row is. The full string stays available to the page (shown on hover).

export const UNKNOWN_DEVICE = "Unknown device";

// Order matters: Edge, Opera and Samsung Internet also say "Chrome", Chrome also says "Safari".
const BROWSERS: [RegExp, string][] = [
    [/\bEdg(e|A|iOS)?\//, "Edge"],
    [/\b(OPR|Opera)\//, "Opera"],
    [/\bSamsungBrowser\//, "Samsung Internet"],
    [/\b(Firefox|FxiOS)\//, "Firefox"],
    [/\b(Chrome|CriOS|Chromium)\//, "Chrome"],
    [/\bVersion\/[\d.]+.*\bSafari\//, "Safari"],
];

// Order matters: Android says "Linux", iPhone / iPad say "Mac OS X", ChromeOS says "X11".
const SYSTEMS: [RegExp, string][] = [
    [/\bWindows\b/, "Windows"],
    [/\biPhone\b/, "iPhone"],
    [/\biPad\b/, "iPad"],
    [/\bAndroid\b/, "Android"],
    [/\bCrOS\b/, "ChromeOS"],
    [/\bMacintosh\b|\bMac OS X\b/, "macOS"],
    [/\bLinux\b/, "Linux"],
];

const first = (list: [RegExp, string][], userAgent: string) => list.find(([pattern]) => pattern.test(userAgent))?.[1];

/** "Edge on Windows", "Safari on iPhone", just "Firefox" or "Android" when only one is known, else "Unknown device". */
export function deviceName(userAgent: string): string {
    const browser = first(BROWSERS, userAgent);
    const system = first(SYSTEMS, userAgent);
    if (browser && system) return `${browser} on ${system}`;
    return browser ?? system ?? UNKNOWN_DEVICE;
}
