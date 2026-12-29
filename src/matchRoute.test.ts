import { expect, it } from "vitest";
import { pageAddress } from "./matchRoute";

it.each([
    ["", "/notes"],
    ["?id=9", "/notes?id=9"],
    ["?", "/notes"], // the server sees the lone `?`, the browser's `location.search` doesn't have it
])("a page's address with the query %j is %j, on the server as in the browser", (search, address) => {
    expect(pageAddress({ pathname: "/notes", search })).toBe(address);
});
