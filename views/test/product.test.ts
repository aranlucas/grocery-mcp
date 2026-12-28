import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ProductDetailView } from "../app/views/product-detail.js";
import type { ProductData } from "../shared/types.js";

function render(product: ProductData) {
  return renderToStaticMarkup(
    createElement(ProductDetailView, {
      data: { view: "get_product", product },
      app: null,
      canCallTools: true,
    }),
  );
}

it("labels missing store data without treating the product as sold out", () => {
  const html = render({ upc: "123", name: "Milk" });
  expect(html).toContain("Price unavailable");
  expect(html).toContain("Stock unknown");
  expect(html).toContain("Pickup unknown");
  expect(html).not.toContain("Out of Stock");
  expect(html).toContain('aria-label="Add to Cart: Milk"');
  expect(html).not.toMatch(/<button[^>]* disabled=""[^>]*aria-label="Add to Cart: Milk"/);
});

it("still disables cart adds when stock is explicitly unavailable", () => {
  const html = render({ upc: "123", name: "Milk", available: false, pickup: true });
  expect(html).toContain("Out of Stock");
  expect(html).not.toContain("Stock unknown");
  expect(html).not.toContain(">Pickup<");
  expect(html).toMatch(/<button[^>]* disabled=""[^>]*aria-label="Add to Cart: Milk"/);
});
