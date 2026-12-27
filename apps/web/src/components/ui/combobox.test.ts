import { describe, expect, it } from "vitest";
import {
  filterComboboxOptions,
  type ComboboxOption,
} from "@/components/ui/combobox";

const SAMPLE_OPTIONS: ComboboxOption[] = [
  { value: "1", label: "Dairy item 123347", searchText: "DAIRY 123347" },
  {
    value: "2",
    label: "Bread and bakery item 103665",
    searchText: "BREAD/BAKERY 103665",
  },
  { value: "3", label: "Eggs item 208384", searchText: "EGGS 208384" },
];

describe("filterComboboxOptions", () => {
  it("returns all options when query is empty or whitespace", () => {
    expect(filterComboboxOptions(SAMPLE_OPTIONS, "")).toHaveLength(3);
    expect(filterComboboxOptions(SAMPLE_OPTIONS, "   ")).toHaveLength(3);
  });

  it("matches by label or SKU searchText case-insensitively", () => {
    expect(filterComboboxOptions(SAMPLE_OPTIONS, "dairy")).toEqual([
      SAMPLE_OPTIONS[0],
    ]);
    expect(filterComboboxOptions(SAMPLE_OPTIONS, "208384")).toEqual([
      SAMPLE_OPTIONS[2],
    ]);
    expect(filterComboboxOptions(SAMPLE_OPTIONS, "bread/bakery")).toEqual([
      SAMPLE_OPTIONS[1],
    ]);
  });

  it("returns empty array when no options match", () => {
    expect(filterComboboxOptions(SAMPLE_OPTIONS, "999999")).toEqual([]);
  });
});
