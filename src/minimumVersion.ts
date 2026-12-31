/**
 * The oldest version a tab that is still open may go on with. A tab from an older one gets a dialog with nothing but
 * "Refresh"; every other tab gets the notice it can put off.
 *
 * Set it to the version of the release itself (`package.json`), in the commit of that release, when an open tab must not
 * go on: the API no longer takes what it sends, or it has a security hole. What was typed and not saved is lost, so not
 * for an ordinary release. Leave it there afterwards: who skipped that release still has to refresh.
 */
export const MINIMUM_VERSION = "0.0.0";
