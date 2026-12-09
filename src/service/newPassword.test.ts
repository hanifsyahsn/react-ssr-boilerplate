import { describe, expect, it } from "vitest";
import { newPasswordProblem } from "./newPassword";

// A new password is checked for length before it is sent, with the backend's own texts and counting.
describe("newPasswordProblem", () => {
    it("accepts 8 characters and 72 bytes, the backend's limits", () => {
        expect(newPasswordProblem("abcdefgh")).toBeNull();
        expect(newPasswordProblem("a".repeat(72))).toBeNull();
    });

    it("refuses fewer than 8 characters with the backend's text", () => {
        expect(newPasswordProblem("abcdefg")).toBe("Password must be at least 8 characters long.");
    });

    it("counts characters, not UTF-16 units: 8 emoji are 8 characters", () => {
        expect(newPasswordProblem("😀".repeat(7))).toBe("Password must be at least 8 characters long.");
        expect(newPasswordProblem("😀".repeat(8))).toBeNull();
    });

    it("refuses more than 72 bytes with the backend's text: 37 accented letters are 74 bytes", () => {
        expect(newPasswordProblem("é".repeat(37))).toBe(
            "Password must be at most 72 bytes (accented letters, non-Latin scripts and emoji take more than one byte each)."
        );
    });

    it("counts in NFC like the server: e + combining accent is one two-byte é", () => {
        // 36 decomposed "é" are 72 characters and 108 bytes as typed, but 36 characters and 72 bytes in NFC.
        expect(newPasswordProblem("é".repeat(36))).toBeNull();
    });

    it("names the field with the label it is given (change password: New password)", () => {
        expect(newPasswordProblem("short", "New password")).toBe("New password must be at least 8 characters long.");
    });
});
