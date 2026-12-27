import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FilterDisclosure } from "@/components/calendar/FilterDisclosure";

describe("filter disclosure", () => {
  it("starts collapsed and shows the current filter summary", () => {
    const html = renderToStaticMarkup(
      createElement(FilterDisclosure, {
        label: "Categories",
        summary: "2 selected",
        children: createElement("button", null, "Faith")
      })
    );

    expect(html).toContain('<details class="filter-disclosure">');
    expect(html).toContain("Categories");
    expect(html).toContain("2 selected");
    expect(html).not.toContain('<details class="filter-disclosure" open>');
  });
});
