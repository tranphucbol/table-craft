import { describe, expect, it } from "vitest";
import {
  initialShown,
  siblingDatabases,
  splitShown,
  type ShownLists,
} from "@table-craft/desktop/renderer/model/shownDatabases.js";

const LISTS: ShownLists = { namespaces: ["table_craft"], databases: ["table_craft", "postgres", "reports"] };

describe("shown databases", () => {
  it("givenSourceDatabaseAlsoDiscovered_whenSiblingsListed_thenItIsLeftOut", () => {
    expect(siblingDatabases(LISTS)).toEqual(["postgres", "reports"]);
  });

  it("givenOwnDatabaseAndOneSiblingPicked_whenSplit_thenOwnStaysANamespace", () => {
    expect(splitShown(["table_craft", "postgres"], LISTS, undefined)).toEqual({
      shownNamespaces: ["table_craft"],
      shownDatabases: ["postgres"],
    });
  });

  it("givenAllPicked_whenSplit_thenNamespacesClearAndEveryKnownSiblingIsSelected", () => {
    expect(splitShown(undefined, LISTS, undefined)).toEqual({
      shownNamespaces: undefined,
      shownDatabases: ["postgres", "reports"],
    });
  });

  it("givenSavedDatabaseNotYetDiscovered_whenSplit_thenItStaysSelected", () => {
    expect(splitShown(["table_craft"], LISTS, ["archive"]).shownDatabases).toEqual(["archive"]);
  });

  it("givenNothingSaved_whenOpened_thenNamespacesCheckedAndSiblingsNot", () => {
    expect(initialShown(undefined, undefined, LISTS)).toEqual(["table_craft"]);
  });

  it("givenEverySiblingSelected_whenOpened_thenAllIsChecked", () => {
    expect(initialShown(undefined, ["postgres", "reports"], LISTS)).toBeUndefined();
  });

  it("givenSchemaAllowList_whenOpened_thenItAndTheSelectedSiblingsAreChecked", () => {
    expect(initialShown([], ["reports"], LISTS)).toEqual(["reports"]);
  });
});
